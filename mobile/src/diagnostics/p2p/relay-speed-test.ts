import { loadHosts } from '../../host-catalog/host-store'
import { prepareMobileDeviceKeyAuthSession } from '../../transport/encryption/mobile-device-key-auth-session'
import { readMobileRelayCredentialBundle } from '../../host-credentials/mobile-relay-credential-bundle'
import { showPassOf } from '../../account/computers/phone-pass'
import { randomSecureBytes } from '../../platform/random-secure-bytes'
import { resolveRelayEndpoint } from '../../../../src/shared/remote-runtime/relay/client/relay-director-resolve'
import { encodeBase64Url } from '../../../../src/shared/text/base64-url'
import { routeSettings } from '../../transport/connection/route-settings'
import { connectMobileRelayRpcSession } from '../../transport/relay/mobile-relay-rpc-session'
import { waitForAuthenticated } from '../../transport/relay/replacement-session-authentication'
import { measureRelaySpeed } from './p2p-diagnostics-rpc'

const CONNECT_MS = 12_000
const TEST_MS = 40_000

export type RelaySpeed =
  | { ok: true; rttMs: number; mbps: number }
  | { ok: false; reason: 'off' | 'down' | 'upgrade' | 'busy' }

/** Measures the relay on a connection of its own, and leaves the computer's own one alone. */
export async function testRelaySpeed(hostId: string, signal: AbortSignal): Promise<RelaySpeed> {
  const host = (await loadHosts()).find(({ id }) => id === hostId)
  const bundle = host?.relay && (await readMobileRelayCredentialBundle(hostId, signal))
  if (!host?.relay || !bundle || !routeSettings()?.relay) {
    return { ok: false, reason: 'off' }
  }
  let session: ReturnType<typeof connectMobileRelayRpcSession> | undefined
  const deadline = new AbortController()
  const stop = () => {
    deadline.abort()
    session?.close()
  }
  const timer = setTimeout(stop, TEST_MS)
  signal.addEventListener('abort', stop)
  try {
    const relay = await resolveRelayEndpoint({
      relay: host.relay,
      resumeToken: bundle.current.token
    })
    if (signal.aborted) {
      return { ok: false, reason: 'down' }
    }
    session = connectMobileRelayRpcSession({
      relay,
      resumeToken: bundle.current.token,
      resumeCredentialVersion: bundle.current.version,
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
    await waitForAuthenticated(session, CONNECT_MS, () => deadline.signal.aborted)
    return { ok: true, ...(await measureRelaySpeed(session, deadline.signal)) }
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    const reason =
      message === 'busy'
        ? 'busy'
        : /method.not.found|unknown.method/i.test(message)
          ? 'upgrade'
          : 'down'
    return { ok: false, reason }
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', stop)
    session?.close()
  }
}
