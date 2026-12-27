import WebSocket from 'ws'
import { isIPv4 } from 'node:net'
export type LanMiss =
  | 'lan_disabled'
  | 'lan_no_address'
  | 'lan_unreachable'
  | 'lan_timeout'
  | 'lan_not_verified'
// What the attempt that got furthest ran into.
const progress: LanMiss[] = ['lan_no_address', 'lan_unreachable', 'lan_timeout', 'lan_not_verified']
function direct(address: string, signal: AbortSignal) {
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
    const s = new WebSocket(url, { handshakeTimeout: 1500, perMessageDeflate: false })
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
  missed?: (reason: LanMiss) => void
) {
  if (signal.aborted) {
    return null
  }
  const attempts = addresses.map(() => new AbortController())
  let winner: AbortController | undefined
  let furthest = 0
  const miss = (reason: LanMiss) => {
    furthest = Math.max(furthest, progress.indexOf(reason))
  }
  const stop = () => {
    for (const attempt of attempts) {
      if (attempt !== winner) {
        attempt.abort()
      }
    }
  }
  signal.addEventListener('abort', stop, { once: true })
  const timer = setTimeout(stop, 2000)
  try {
    return await Promise.any(
      addresses.map(async (address, i) => {
        const attempt = attempts[i]!
        let opened = false
        try {
          const socket = await open(address, attempt.signal)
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
          miss(late ? 'lan_timeout' : opened ? 'lan_not_verified' : 'lan_unreachable')
          attempt.abort()
          throw error
        }
      })
    ).catch(() => {
      if (!signal.aborted) {
        missed?.(progress[furthest]!)
      }
      return null
    })
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', stop)
    stop()
  }
}
