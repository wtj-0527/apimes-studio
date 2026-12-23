import WebSocket from 'ws'
import { isIPv4 } from 'node:net'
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
    s.on('error', () => reject(new Error('network')))
    s.once('open', () => resolve(s))
  })
}

export async function selectDirect<T>(
  addresses: string[],
  signal: AbortSignal,
  authenticate: (s: WebSocket) => Promise<T>,
  open = direct
) {
  if (signal.aborted) {
    return null
  }
  const attempts = addresses.map(() => new AbortController())
  let winner: AbortController | undefined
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
        try {
          const socket = await open(address, attempt.signal)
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
          attempt.abort()
          throw error
        }
      })
    ).catch(() => null)
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', stop)
    stop()
  }
}
