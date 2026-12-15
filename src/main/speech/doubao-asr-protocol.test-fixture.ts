import { promisify } from 'node:util'
import { gzip as gzipCallback } from 'node:zlib'

const gzip = promisify(gzipCallback)

/** Builds what the Volcengine server sends, for tests and the local mock server. */
export async function encodeDoubaoServerResponse(
  sequence: number,
  result: { text: string; utterances?: { text: string; definite: boolean }[] }
): Promise<Buffer> {
  const body = await gzip(Buffer.from(JSON.stringify({ result }), 'utf8'))
  const out = Buffer.alloc(12 + body.length)
  out[0] = 0x11
  out[1] = (0b1001 << 4) | (sequence < 0 ? 0b0011 : 0b0001)
  out[2] = (0b0001 << 4) | 0b0001
  out.writeInt32BE(sequence, 4)
  out.writeUInt32BE(body.length, 8)
  body.copy(out, 12)
  return out
}

export function encodeDoubaoServerError(code: number, message: string): Buffer {
  const body = Buffer.from(message, 'utf8')
  const out = Buffer.alloc(12 + body.length)
  out[0] = 0x11
  out[1] = 0b1111 << 4
  out[2] = 0
  out.writeUInt32BE(code, 4)
  out.writeUInt32BE(body.length, 8)
  body.copy(out, 12)
  return out
}
