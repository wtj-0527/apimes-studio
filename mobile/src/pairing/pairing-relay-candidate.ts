import { relayConnectWebSocketUrl } from '../../../src/shared/remote-runtime/relay/client/relay-connect-url'
import { PairedE2EEAuthenticationError } from '../../../src/shared/remote-runtime/relay/client/paired-e2ee-v2-physical-channel'
import type { PairingRelay } from '../../../src/shared/remote-runtime/pairing/mobile-relay-pairing-offer'
import { hostStatusProbe } from '../transport/connection/host-status-probe-operations'
import type { MobileRelayPairingJournal } from './mobile-relay-pairing-journal'
import { RelayOuterError } from '../../../src/shared/remote-runtime/relay/client/relay-e2ee-link'
import type { PairingCandidateClient, RelayProgress } from './mobile-relay-physical-client'
import {
  RelayDirectorAcceptedInvite,
  RelayDirectorMoveNotNewerError,
  RelayDirectorUnavailable
} from './mobile-relay-invite-director'
import {
  createPairingRelayLogger,
  pairingRelayErrorDetail
} from '../diagnostics/connection/pairing-relay-log'
import { redactSocketEndpoint } from '../diagnostics/connection/socket-event-debug'
import type { ConnectionLogSink } from '../diagnostics/connection/connection-log-types'

export function createRecoveringPairingRelayCandidate(args: {
  journal: MobileRelayPairingJournal
  connect: (
    relay: PairingRelay,
    onLog?: ConnectionLogSink,
    progress?: (stage: RelayProgress) => void
  ) => PairingCandidateClient
  resolveDirector: (relay: PairingRelay, signal: AbortSignal) => Promise<PairingRelay>
  persistMove: (relay: PairingRelay) => Promise<void>
  now: () => number
  random?: () => number
  sleep?: (delayMs: number) => Promise<void>
  maxRecoveryAttempts?: number
  onLog?: ConnectionLogSink
  onStage?: (stage: RelayProgress | 'dial' | 'director' | 'offline' | 'idle') => void
}): PairingCandidateClient {
  const log = createPairingRelayLogger(args.onLog)
  let relay = pairingRelayFromJournal(args.journal)
  const controller = new AbortController()
  let closed = false
  let generation = 0
  let idle: ReturnType<typeof setTimeout> | undefined
  let directorAcceptedInvite = false
  let sentInvite = false
  let client = dial()

  function dial() {
    const current = ++generation
    sentInvite = false
    args.onStage?.('dial')
    return args.connect(relay, args.onLog, (stage) => {
      if (closed || current !== generation) {
        return
      }
      sentInvite = true
      args.onStage?.(stage)
      if (idle !== undefined) {
        arm()
      }
    })
  }

  function arm() {
    clearTimeout(idle)
    // Leave room for director lookup (5s), invite cooldown (2s) and another dial.
    idle = setTimeout(() => {
      args.onStage?.('idle')
      client.close()
    }, 8_000)
  }

  async function probe(method: string, params: unknown) {
    arm()
    try {
      return await client.sendRequest(method, params)
    } catch (error) {
      if (error instanceof RelayOuterError && error.code === 4404) {
        args.onStage?.('offline')
      }
      throw error
    } finally {
      clearTimeout(idle)
      idle = undefined
      generation++
    }
  }

  return {
    async sendRequest(method, params) {
      if (method !== hostStatusProbe.operation.method) {
        return client.sendRequest(method, params)
      }
      try {
        return await probe(method, params)
      } catch (error) {
        if (closed || relay.inviteExpiresAt <= args.now() || !isDirectorRecoverable(error)) {
          throw error
        }
        return recoverThroughDirector(method, params, error)
      }
    },
    getTranscriptHashB64: () => client.getTranscriptHashB64?.() ?? null,
    close() {
      clearTimeout(idle)
      closed = true
      controller.abort()
      client.close()
    }
  }

  async function recoverThroughDirector(method: string, params: unknown, initialError: unknown) {
    const maxAttempts = args.maxRecoveryAttempts ?? 3
    const random = args.random ?? Math.random
    const sleep =
      args.sleep ?? ((delayMs) => new Promise((resolve) => setTimeout(resolve, delayMs)))
    const backOff = async (attempt: number, floorMs = 0): Promise<void> => {
      const capMs = Math.min(2_000, 100 * 2 ** attempt)
      const delayMs = Math.max(floorMs, Math.floor(random() * (capMs + 1)))
      if (delayMs > 0) {
        log('info', `Relay: backing off ${delayMs}ms`)
        await sleep(delayMs)
      }
    }
    let lastError = initialError
    log('warn', 'Relay: cell dial failed', pairingRelayErrorDetail(initialError))
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      if (closed || relay.inviteExpiresAt <= args.now()) {
        log('error', 'Relay: recovery gave up', closed ? 'pairing cancelled' : 'invite expired')
        throw lastError
      }
      client.close()
      const combined =
        directorAcceptedInvite ||
        relayConnectWebSocketUrl(relay.directorUrl, relay.relayHostId) ===
          relayConnectWebSocketUrl(relay.cellUrl, relay.relayHostId)
      args.onStage?.('director')
      log(
        'info',
        combined
          ? 'Relay: redialing current cell'
          : `Relay: resolving director (attempt ${attempt + 1}/${maxAttempts})`,
        redactSocketEndpoint(relay.directorUrl)
      )
      try {
        let moved: PairingRelay | undefined
        try {
          // A combined server would reserve the invite and spend an attempt on discovery.
          if (!combined) {
            moved = await args.resolveDirector(relay, controller.signal)
          }
        } catch (error) {
          if (!(
            error instanceof RelayDirectorMoveNotNewerError ||
            error instanceof RelayDirectorUnavailable
          )) {
            throw error
          }
          if (error instanceof RelayDirectorAcceptedInvite) {
            directorAcceptedInvite = true
            sentInvite = true
          }
          log(
            'info',
            directorAcceptedInvite
              ? 'Relay: director accepted invite without a move'
              : error instanceof RelayDirectorUnavailable
                ? 'Relay: director unavailable'
                : directorEchoedCurrentAssignment(error, relay)
                  ? 'Relay: director kept current assignment'
                  : 'Relay: director has no newer assignment',
            redactSocketEndpoint(relay.cellUrl)
          )
        }
        if (closed) {
          throw lastError
        }
        if (moved) {
          await args.persistMove(moved)
          log('info', 'Relay: cell moved', redactSocketEndpoint(moved.cellUrl))
          relay = moved
        }
        // A reserved invite cools down for two seconds after the old socket closes.
        await backOff(
          attempt,
          moved ? 0 : sentInvite ? INVITE_COOLDOWN_MS : NOT_NEWER_RETRY_FLOOR_MS
        )
        if (closed || relay.inviteExpiresAt <= args.now()) {
          throw lastError
        }
        client = dial()
        return await probe(method, params)
      } catch (error) {
        lastError = error
        if (closed || relay.inviteExpiresAt <= args.now()) {
          throw error
        }
        log('warn', `Relay: recovery attempt ${attempt + 1} failed`, pairingRelayErrorDetail(error))
        if (!isDirectorRecoverable(error) || attempt + 1 >= maxAttempts) {
          log('error', 'Relay: recovery gave up', `after ${attempt + 1} attempt(s)`)
          throw error
        }
        await backOff(attempt)
      }
    }
    throw lastError
  }
}

// Floor confirmed-assignment retries so near-zero jitter cannot hammer the refusing cell.
export const INVITE_COOLDOWN_MS = 2_250
const NOT_NEWER_RETRY_FLOOR_MS = 250

function directorEchoedCurrentAssignment(error: unknown, relay: PairingRelay): boolean {
  return (
    error instanceof RelayDirectorMoveNotNewerError &&
    error.assignmentEpoch === relay.assignmentEpoch &&
    error.cellUrl === relay.cellUrl &&
    error.currentAssignmentEpoch === relay.assignmentEpoch &&
    error.currentCellUrl === relay.cellUrl
  )
}

function pairingRelayFromJournal(journal: MobileRelayPairingJournal): PairingRelay {
  return {
    ...journal.metadata.relay,
    inviteToken: journal.secrets.inviteToken
  }
}

function isDirectorRecoverable(error: unknown): boolean {
  if (error instanceof PairedE2EEAuthenticationError) {
    return false
  }
  if (!(error instanceof RelayOuterError)) {
    return true
  }
  // Retry only failures before invite reservation (4409/4503) or cell arrival (1006); 4429 may indicate a busy invite or rate limit.
  return error.code === 4409 || error.code === 4503 || error.code === 1006
}
