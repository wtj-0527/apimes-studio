import WebSocket from 'ws'
import { isIPv4 } from 'node:net'
export type LanMiss =
  | 'lan_disabled'
  | 'lan_no_address'
  | 'lan_unreachable'
  | 'lan_timeout'
  | 'lan_not_verified'
export type LanMisses = { reason: LanMiss } & Partial<Record<AddressKind, LanMiss>>
type AddressKind = 'lan' | 'tailscale' | 'otherAddress'
const kinds = ['lan', 'tailscale', 'otherAddress'] as const
function kindOf(address: string): AddressKind {
  const host = URL.canParse(address) ? new URL(address).hostname : ''
  if (/^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(host)) {
    return 'lan'
  }
  return /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host) ? 'tailscale' : 'otherAddress'
}
// Of several addresses of one kind, the one that got furthest counts.
const progress: LanMiss[] = ['lan_no_address', 'lan_unreachable', 'lan_timeout', 'lan_not_verified']
function direct(address: string, signal: AbortSignal, handshakeTimeout: number) {
  return new Promise<WebSocket>((resolve, reject) => {
    const url = new URL(address)
    if (
      url.protocol !== 'ws:' ||
      !isIPv4(url.hostname) ||
      url.username ||
      url.password ||
      url.pathname !== '/' ||
      url.search ||
      url.hash ||
      /^(0|127|169\.254|22[4-9]|23\d)\./.test(url.hostname) ||
      Number(url.port) < 1024
    ) {
      throw new Error('address')
    }
    const s = new WebSocket(url, { handshakeTimeout, perMessageDeflate: false })
    const stop = () => s.terminate()
    signal.addEventListener('abort', stop, { once: true })
    s.once('close', () => {
      signal.removeEventListener('abort', stop)
      reject(new Error('closed'))
    })
    s.on('error', (error: NodeJS.ErrnoException) => {
      const late = error.code === 'ETIMEDOUT' || error.message.includes('timed out')
      reject(new Error(late ? 'timeout' : 'network'))
    })
    s.once('open', () => resolve(s))
  })
}

export async function selectDirect<T>(
  addresses: string[],
  signal: AbortSignal,
  authenticate: (s: WebSocket) => Promise<T>,
  open = direct,
  missed?: (miss: LanMisses) => void,
  // Another route already works, so a slow answer is worth waiting for.
  patient = false
) {
  if (signal.aborted) {
    return null
  }
  const attempts = addresses.map(() => new AbortController())
  let winner: AbortController | undefined
  const misses: Partial<Record<AddressKind, LanMiss>> = {}
  const miss = (address: string, reason: LanMiss) => {
    const kind = kindOf(address)
    const before = misses[kind]
    if (!before || progress.indexOf(reason) > progress.indexOf(before)) {
      misses[kind] = reason
    }
  }
  const stop = () => {
    for (const attempt of attempts) {
      if (attempt !== winner) {
        attempt.abort()
      }
    }
  }
  signal.addEventListener('abort', stop, { once: true })
  const timer = setTimeout(stop, patient ? 5000 : 2000)
  try {
    return await Promise.any(
      addresses.map(async (address, i) => {
        const attempt = attempts[i]!
        let opened = false
        try {
          const socket = await open(address, attempt.signal, patient ? 4000 : 1500)
          opened = true
          const handshake = await authenticate(socket)
          if (
            signal.aborted ||
            attempt.signal.aborted ||
            winner ||
            socket.readyState !== WebSocket.OPEN
          ) {
            throw new Error('closed')
          }
          winner = attempt
          const close = () => attempt.abort()
          signal.addEventListener('abort', close, { once: true })
          socket.once('close', () => signal.removeEventListener('abort', close))
          return { socket, handshake }
        } catch (error) {
          const late =
            attempt.signal.aborted || (error instanceof Error && error.message === 'timeout')
          miss(address, late ? 'lan_timeout' : opened ? 'lan_not_verified' : 'lan_unreachable')
          attempt.abort()
          throw error
        }
      })
    ).catch(() => {
      if (!signal.aborted) {
        const kind = kinds.find((each) => misses[each])
        missed?.({ ...misses, reason: (kind && misses[kind]) ?? 'lan_no_address' })
      }
      return null
    })
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', stop)
    stop()
  }
}
