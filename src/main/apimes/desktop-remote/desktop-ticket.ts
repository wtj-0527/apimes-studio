import { chromiumNetError } from '../../network/chromium-net-error'
import { mainSessionFetch } from '../../network/main-session-fetch'
import { directFetchWithOsTrust } from '../../network/node-system-ca'
import { resolveConfiguredOrSystemProxyEnv } from '../../network/system-proxy-child-env'

/** How far one ticket request got. Never an address or a token. */
export type TicketTrace = {
  step: 'clock' | 'account' | 'send' | 'answer'
  httpStatus?: number
  systemProxy?: boolean
  /** The system proxy did not answer, so the request also went out without it. */
  direct?: boolean
}

// A renewal has 4s in total. Two seconds are several round trips through a working proxy, and leave
// as long for a new direct connection. The WebSocket allows 3s because its dials have 10s or more.
export const PROXY_ANSWER_MS = 2000

// Certificate errors, a proxy login and Orca's own proxy guard are answers, not a dead proxy.
const DEAD_PROXY = new Set(
  [
    'PROXY_CONNECTION_FAILED',
    'TUNNEL_CONNECTION_FAILED',
    'SOCKS_CONNECTION_FAILED',
    'SOCKS_CONNECTION_HOST_UNREACHABLE',
    'CONNECTION_REFUSED',
    'CONNECTION_RESET',
    'CONNECTION_CLOSED',
    'CONNECTION_ABORTED',
    'CONNECTION_FAILED',
    'CONNECTION_TIMED_OUT',
    'TIMED_OUT',
    'EMPTY_RESPONSE',
    'ADDRESS_UNREACHABLE',
    'NETWORK_CHANGED',
    'HTTP2_PING_FAILED'
  ].map((name) => `net::ERR_${name}`)
)

// The same order as the relay WebSocket: an inherited proxy and Orca's own setting stay strict.
async function usesSystemProxy(url: URL) {
  const { source } = await resolveConfiguredOrSystemProxyEnv(undefined, {
    targetUrls: [url.href],
    resolveTimeoutMs: PROXY_ANSWER_MS
  })
  return source === 'system' || source === 'unsupported-system-proxy'
}

/**
 * Like the relay WebSocket, a system proxy gets a head start and then races one direct request.
 * `init` signs each request anew: the service refuses a repeated operation, and issuing a second
 * ticket neither spends the first nor takes a connection slot.
 */
export async function fetchTicket(
  url: URL,
  init: () => RequestInit,
  signal: AbortSignal,
  trace: TicketTrace
): Promise<Response> {
  const system = usesSystemProxy(url).catch(() => false)
  const viaProxy = new AbortController()
  const proxied = mainSessionFetch(url, {
    ...init(),
    signal: AbortSignal.any([signal, viaProxy.signal])
  })
  void system.then((value) => {
    trace.systemProxy = value
  })
  const dead = (error: unknown) => DEAD_PROXY.has(chromiumNetError(error) ?? '')
  let timer: ReturnType<typeof setTimeout> | undefined
  const early = await Promise.race([
    proxied.catch(async (error: unknown) => {
      if (signal.aborted || !dead(error) || !(await system)) {
        throw error
      }
      return undefined
    }),
    new Promise<undefined>((resolve) => {
      timer = setTimeout(() => resolve(undefined), PROXY_ANSWER_MS)
    })
  ]).finally(() => clearTimeout(timer))
  if (early) {
    return early
  }
  if (!(await system) || signal.aborted) {
    return proxied
  }
  trace.direct = true
  const viaDirect = new AbortController()
  const direct = (async () =>
    directFetchWithOsTrust(url, {
      ...init(),
      signal: AbortSignal.any([signal, viaDirect.signal])
    }))()
  return new Promise<Response>((resolve, reject) => {
    let settled = false
    let failures = 0
    const finish = (loser: AbortController, run: () => void) => {
      settled = true
      loser.abort()
      run()
    }
    const failed = (error: unknown) => {
      if (++failures === 2 && !settled) {
        settled = true
        reject(error)
      }
    }
    const won = (loser: AbortController, straight: boolean) => (response: Response) => {
      if (settled) {
        void response.body?.cancel().catch(() => {})
        return
      }
      trace.direct = straight
      finish(loser, () => resolve(response))
    }
    proxied.then(won(viaDirect, false), (error) => {
      if (!settled && !signal.aborted && !dead(error)) {
        return finish(viaDirect, () => reject(error))
      }
      failed(error)
    })
    direct.then(won(viaProxy, true), failed)
  })
}
