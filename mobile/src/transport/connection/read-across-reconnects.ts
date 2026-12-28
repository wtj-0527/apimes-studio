import type { RpcClient } from '../rpc/rpc-client-contract'

type Connection = Pick<
  RpcClient,
  'getState' | 'getLastConnectedAt' | 'getGeneration' | 'onStateChange'
>

const ATTEMPTS = 3
const RECONNECT_WAIT_MS = 20_000

/** Differs once the client moved to another physical connection, e.g. from the relay to a direct one. */
export function connectionEpoch(client: Omit<Connection, 'onStateChange'>): string {
  return `${client.getState()}:${client.getLastConnectedAt() ?? ''}:${client.getGeneration?.() ?? ''}`
}

function untilConnected(client: Connection, signal?: AbortSignal): Promise<boolean> {
  if (client.getState() === 'connected') {
    return Promise.resolve(true)
  }
  return new Promise((resolve) => {
    const settle = (connected: boolean) => {
      clearTimeout(timer)
      unsubscribe()
      signal?.removeEventListener('abort', onAbort)
      resolve(connected)
    }
    const onAbort = () => settle(false)
    const timer = setTimeout(onAbort, RECONNECT_WAIT_MS)
    const unsubscribe = client.onStateChange((state) => {
      if (state === 'connected') {
        settle(true)
      }
    })
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * Repeats an idempotent read that its connection was swapped or lost under; other failures pass through.
 * Make one per transfer: it waits for a reconnect only once that transfer has seen a connection.
 */
export function readsAcrossReconnects(client: Connection) {
  let seenConnected = client.getState() === 'connected'
  return async <T>(signal: AbortSignal | undefined, read: () => Promise<T>): Promise<T> => {
    for (let attempt = 1; ; attempt += 1) {
      const epoch = connectionEpoch(client)
      seenConnected ||= client.getState() === 'connected'
      try {
        return await read()
      } catch (error) {
        const sameConnection =
          client.getState() === 'connected' && connectionEpoch(client) === epoch
        if (
          !seenConnected ||
          sameConnection ||
          attempt === ATTEMPTS ||
          signal?.aborted ||
          !(await untilConnected(client, signal))
        ) {
          throw error
        }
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
