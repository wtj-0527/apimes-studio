import type { IncomingMessage } from 'node:http'
import { isIP } from 'node:net'
import { CONNECTOR_LIMITS } from '@apimes-cloud/connector-contract'

export class Quota {
  private counts = new Map<string, number>()
  private until = 0
  allow(key: string, max: number) {
    if (Date.now() >= this.until) {
      this.counts.clear()
      this.until = Date.now() + 60000
    }
    const n = this.counts.get(key) ?? 0
    if (n >= max || (!n && this.counts.size >= 50000)) {
      return false
    }
    this.counts.set(key, n + 1)
    return true
  }
}
export async function raw(req: IncomingMessage, limit: number) {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) {
      throw new RangeError('request too large')
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}
export async function body(req: IncomingMessage) {
  return JSON.parse((await raw(req, CONNECTOR_LIMITS.maxRequestBytes)).toString()) as unknown
}
/** Who is asking: the gateway's word for it, only when the gateway is what connected. */
export function addressOf(req: IncomingMessage) {
  const addr = req.socket.remoteAddress
  const header = req.headers['x-real-ip']
  return addr === '127.0.0.1' &&
    process.env.CONNECTOR_TRUST_PROXY === '1' &&
    typeof header === 'string' &&
    isIP(header)
    ? header
    : addr
}
export const bearer = (req: IncomingMessage) => req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1]
