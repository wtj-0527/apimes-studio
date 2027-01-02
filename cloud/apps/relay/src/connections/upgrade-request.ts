import type { IncomingMessage } from 'node:http'
import type { WebSocket, RawData } from 'ws'
import { RELAY_CLOSE_CODE } from '@apimes-cloud/relay-contract/close-codes'
import { closeRelayWebSocket } from './relay-websocket-close.js'

// Malformed upgrade paths must return client errors; an uncaught listener URIError kills the process.
export function decodePathSegment(value: string): string | null {
  try {
    return decodeURIComponent(value)
  } catch {
    return null
  }
}

export function rejectUpgrade(
  socket: NodeJS.WritableStream,
  status: number,
  message: string,
  retryAfterSeconds?: number
): void {
  const retryAfter = retryAfterSeconds === undefined ? '' : `Retry-After: ${retryAfterSeconds}\r\n`
  socket.write(
    `HTTP/1.1 ${status} ${message}\r\n${retryAfter}Connection: close\r\nContent-Length: 0\r\n\r\n`
  )
  if ('destroy' in socket && typeof socket.destroy === 'function') {
    socket.destroy()
  }
}

export function refusePhone(webSocket: WebSocket, reason: string): void {
  const code = RELAY_CLOSE_CODE.BAD_OUTER_CREDENTIAL
  webSocket.send(JSON.stringify({ type: 'relay-hello', ok: false, code }))
  closeRelayWebSocket(webSocket, code, reason)
}

export function firstHeader(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value
}

export function admissionSource(request: IncomingMessage): string {
  const forwarded = request.headers['x-forwarded-for']
  const chain = (Array.isArray(forwarded) ? forwarded.join(',') : (forwarded ?? ''))
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
  // Google Front End appends client and load-balancer addresses after any
  // caller-supplied values, so only the penultimate hop is trustworthy.
  return chain.length >= 2 ? chain.at(-2)! : (request.socket.remoteAddress ?? 'unknown')
}

export function firstPayload(raw: RawData, expectedType: string): unknown {
  try {
    const parsed = JSON.parse(raw.toString()) as Record<string, unknown>
    if (parsed.type !== expectedType) {
      return null
    }
    const { type: _type, ...rest } = parsed
    return rest
  } catch {
    return null
  }
}
