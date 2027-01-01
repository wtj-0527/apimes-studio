import { loadHosts } from '../../host-catalog/host-store'
import { prepareMobileDeviceKeyAuthSession } from '../../transport/encryption/mobile-device-key-auth-session'
import { readMobileRelayCredentialBundle } from '../../host-credentials/mobile-relay-credential-bundle'
import { showPassOf } from '../../account/computers/phone-pass'
import { randomSecureBytes } from '../../platform/random-secure-bytes'
import { toError } from '../../../../src/shared/errors/to-error'
import {
  dialRelayThroughDirectorFallback,
  RelayDialAbortedError
} from '../../../../src/shared/remote-runtime/relay/client/relay-director-fallback'
import { isPhoneDirectorResolutionFailure } from '../../transport/relay/mobile-relay-director-fallback'
import { relayDialCandidates } from '../../transport/relay/mobile-relay-credential-selection'
import {
  RelayCredentialEligibility,
  isExplicitCredentialRejection
} from '../../transport/relay/relay-credential-eligibility'
import {
  RelayResolveTimeoutBudget,
  RelayDirectorResolveTimeoutError,
  resolveRelayEndpoint
} from '../../../../src/shared/remote-runtime/relay/client/relay-director-resolve'
import { encodeBase64Url } from '../../../../src/shared/text/base64-url'
import { routeSettings } from '../../transport/connection/route-settings'
import { connectMobileRelayRpcSession } from '../../transport/relay/mobile-relay-rpc-session'
import { waitForAuthenticated } from '../../transport/relay/replacement-session-authentication'
import { createRelayRecoveryLog } from '../connection/mobile-relay-recovery-log'
import { connectionLogStore } from '../connection/persisted-connection-log-store'
import { measureRelaySpeed, RELAY_SPEED_TEST_MS } from './p2p-diagnostics-rpc'

const CONNECT_MS = 12_000

export type RelaySpeed =
  | { ok: true; rttMs: number; mbps: number }
  | { ok: false; reason: 'off' | 'down' | 'upgrade' | 'busy' }

async function resolveForTest(
  input: Parameters<typeof resolveRelayEndpoint>[0],
  signal: AbortSignal
) {
  const budget = new RelayResolveTimeoutBudget()
  const resolve = () =>
    resolveRelayEndpoint({
      ...input,
      timeoutMs: budget.timeoutMs,
      fetchImpl: (url, init) => {
        if (signal.aborted) {
          throw new RelayDialAbortedError()
        }
        return fetch(url, {
          ...init,
          signal: init.signal ? AbortSignal.any([signal, init.signal]) : signal
        })
      }
    })
  try {
    return await resolve()
  } catch (error) {
    if (signal.aborted || !(error instanceof RelayDirectorResolveTimeoutError)) {
      throw error
    }
    budget.failed(error)
    return resolve()
  }
}

/** Measures the relay on a connection of its own, and leaves the computer's own one alone. */
export async function testRelaySpeed(hostId: string, signal: AbortSignal): Promise<RelaySpeed> {
  const started = Date.now()
  let stage: 'resolve' | 'connect' | 'rtt' | 'read' = 'resolve'
  let bytesRead = 0
  const failed = (reason: 'busy' | 'upgrade' | 'down'): RelaySpeed => {
    if (!signal.aborted) {
      const log = createRelayRecoveryLog(Date.now, (entry) =>
        connectionLogStore.append(hostId, entry)
      )
      log(
        'speed test failed',
        `stage=${stage} reason=${reason} elapsedMs=${Date.now() - started} bytesRead=${bytesRead}`,
        { level: 'warn' }
      )
    }
    return { ok: false, reason }
  }
  let session: ReturnType<typeof connectMobileRelayRpcSession> | undefined
  const deadline = new AbortController()
  const stop = () => {
    deadline.abort()
    session?.close()
  }
  const timer = setTimeout(stop, RELAY_SPEED_TEST_MS)
  signal.addEventListener('abort', stop)
  try {
    const host = (await loadHosts()).find(({ id }) => id === hostId)
    const bundle = host?.relay && (await readMobileRelayCredentialBundle(hostId, deadline.signal))
    if (!host?.relay || !bundle || !routeSettings()?.relay) {
      return { ok: false, reason: 'off' }
    }
    if (signal.aborted || deadline.signal.aborted) {
      return failed('down')
    }
    let relay = host.relay
    let queried = false
    const aborted = () => signal.aborted || deadline.signal.aborted
    const credentials = new RelayCredentialEligibility(Date.now).eligible(
      ...relayDialCandidates(bundle)
    )
    const open = (credential: typeof bundle.current) =>
      connectMobileRelayRpcSession({
        relay,
        resumeToken: credential.token,
        resumeCredentialVersion: credential.version,
        resumeConfirmReqId: `speed-${encodeBase64Url(randomSecureBytes(12))}`,
        deviceToken: host.deviceToken,
        desktopPublicKeyB64: host.publicKeyB64,
        hostId,
        showPass: showPassOf(host),
        prepareDeviceKeyAuth: (allowDeviceKey) =>
          prepareMobileDeviceKeyAuthSession({
            hostId,
            allowDeviceKey,
            deviceToken: host.deviceToken
          })
      })
    for (const credential of credentials) {
      const result = await dialRelayThroughDirectorFallback({
        relay: () => relay,
        resumeToken: credential.token,
        canResolve: !queried,
        redialUnchanged: credential.token !== bundle.pending?.token,
        isResolutionFailure: isPhoneDirectorResolutionFailure,
        resolveRelay: (input) => {
          stage = 'resolve'
          queried = true
          return resolveForTest(input, deadline.signal)
        },
        // A diagnostic must never overwrite routing adopted by the live connection.
        persistResolvedRelay: async (resolved) => {
          relay = resolved
        },
        dial: async () => {
          if (aborted()) {
            return { ok: false, error: new RelayDialAbortedError() }
          }
          try {
            stage = 'connect'
            session = open(credential)
            await waitForAuthenticated(session, CONNECT_MS, aborted)
            return { ok: true }
          } catch (error) {
            const failure = session?.getFailure() ?? toError(error)
            session?.close()
            session = undefined
            return { ok: false, error: aborted() ? new RelayDialAbortedError() : failure }
          }
        }
      })
      if (result.ok && session && !aborted()) {
        stage = 'rtt'
        const speed = await measureRelaySpeed(session, deadline.signal, (bytes) => {
          stage = 'read'
          bytesRead = bytes
        })
        return { ok: true, ...speed }
      }
      if (result.ok || !isExplicitCredentialRejection(result.error)) {
        break
      }
    }
    return failed('down')
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    const reason =
      message === 'busy'
        ? 'busy'
        : /method.not.found|unknown.method/i.test(message)
          ? 'upgrade'
          : 'down'
    return failed(reason)
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', stop)
    session?.close()
  }
}
