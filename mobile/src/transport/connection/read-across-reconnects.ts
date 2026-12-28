import { translate } from '../../i18n/mobile-i18n'
import type { RpcClient } from '../rpc/rpc-client-contract'
import { classifyConnection, isConnectionDialing } from './connection-health'
import { getLastBackgroundResumeAt } from './socket-deadline-clock'

type Connection = Pick<
  RpcClient,
  'getState' | 'getLastConnectedAt' | 'getGeneration' | 'onStateChange'
> &
  Partial<
    Pick<
      RpcClient,
      'getReconnectAttempt' | 'getPendingPath' | 'getRelayHostReachability' | 'isPairingRejected'
    >
  >

const ATTEMPTS = 3
const RECONNECT_WAIT_MS = 20_000
const RECHECK_MS = 500
const RESUME_REDIAL_MS = 5_000

/** Differs once the client moved to another physical connection, e.g. from the relay to a direct one. */
export function connectionEpoch(client: Omit<Connection, 'onStateChange'>): string {
  return `${client.getState()}:${client.getLastConnectedAt() ?? ''}:${client.getGeneration?.() ?? ''}`
}

/** Whether a dropped connection is worth waiting for; `lostMidway` says this transfer already had one. */
function isComingBack(client: Connection, lostMidway: boolean): boolean {
  const state = client.getState()
  const verdict = classifyConnection(
    {
      state,
      reconnectAttempts: client.getReconnectAttempt?.() ?? 0,
      lastConnectedAt: client.getLastConnectedAt(),
      pendingPath: client.getPendingPath?.(),
      pairingRejected: client.isPairingRejected?.(),
      relayHostReachability: client.getRelayHostReachability?.(),
      omitAdvice: true
    },
    translate
  )
  if (isConnectionDialing(verdict)) {
    return true
  }
  if (verdict.kind === 'auth-failed' || (verdict.kind === 'unreachable' && verdict.relay)) {
    return false
  }
  // Leaving the app suspends the relay; returning redials it a moment later.
  const resumedAt = getLastBackgroundResumeAt()
  const resuming =
    state === 'disconnected' && resumedAt !== null && Date.now() - resumedAt < RESUME_REDIAL_MS
  return lostMidway || resuming
}

function untilConnected(
  client: Connection,
  lostMidway: boolean,
  signal?: AbortSignal
): Promise<boolean> {
  if (client.getState() === 'connected') {
    return Promise.resolve(true)
  }
  if (signal?.aborted || !isComingBack(client, lostMidway)) {
    return Promise.resolve(false)
  }
  return new Promise((resolve) => {
    const settle = (connected: boolean) => {
      clearTimeout(timer)
      clearInterval(recheck)
      unsubscribe()
      signal?.removeEventListener('abort', giveUp)
      resolve(connected)
    }
    const giveUp = () => settle(false)
    const timer = setTimeout(giveUp, RECONNECT_WAIT_MS)
    // Polled, not judged on each change: a redial passes through 'disconnected' on its way.
    const recheck = setInterval(() => {
      if (!isComingBack(client, lostMidway)) {
        giveUp()
      }
    }, RECHECK_MS)
    const unsubscribe = client.onStateChange((state) => {
      if (state === 'connected') {
        settle(true)
      }
    })
    signal?.addEventListener('abort', giveUp, { once: true })
  })
}

/**
 * Sends an idempotent read once connected, and repeats it when its connection was swapped or lost under
 * it; other failures pass through. Make one per transfer.
 */
export function readsAcrossReconnects(client: Connection) {
  let seenConnected = client.getState() === 'connected'
  return async <T>(signal: AbortSignal | undefined, read: () => Promise<T>): Promise<T> => {
    let lost: { error: unknown } | null = null
    for (let attempt = 1; ; attempt += 1) {
      const connected = await untilConnected(client, seenConnected, signal)
      signal?.throwIfAborted()
      if (!connected) {
        if (lost) {
          throw lost.error
        }
        // Not coming back: the read itself names why.
        return read()
      }
      seenConnected = true
      const epoch = connectionEpoch(client)
      try {
        return await read()
      } catch (error) {
        const sameConnection =
          client.getState() === 'connected' && connectionEpoch(client) === epoch
        if (sameConnection || attempt === ATTEMPTS || signal?.aborted) {
          throw error
        }
        lost = { error }
      }
    }
  }
}

function hasConnection<Client extends object>(
  client: Client & Partial<Connection>
): client is Client & Connection {
  return Boolean(client.getState && client.getLastConnectedAt && client.onStateChange)
}

/** For a client that is only sent idempotent reads; a bare sender is used as it is. */
export function sendReadsAcrossReconnects<Client extends Pick<RpcClient, 'sendRequest'>>(
  client: Client & Partial<Connection>
): Pick<RpcClient, 'sendRequest'> {
  if (!hasConnection(client)) {
    return client
  }
  const repeat = readsAcrossReconnects(client)
  return {
    sendRequest: (...args) => repeat(args[2]?.signal, () => client.sendRequest(...args))
  }
}
