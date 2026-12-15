import { randomUUID } from 'node:crypto'
import { promisify } from 'node:util'
import { gunzip as gunzipCallback, gzip as gzipCallback } from 'node:zlib'

const gzip = promisify(gzipCallback)
const gunzip = promisify(gunzipCallback)

// Volcengine's v3 SAUC binary framing: https://www.volcengine.com/docs/6561/1354869
export const DOUBAO_ASR_URL = 'wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async'

/** Local mock servers only: a loopback override can never send the key off this machine. */
export function doubaoAsrUrl(override = process.env.APIMES_STUDIO_DEV_DOUBAO_ASR_URL): string {
  if (!override) {
    return DOUBAO_ASR_URL
  }
  try {
    const url = new URL(override)
    const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
    return loopback && (url.protocol === 'ws:' || url.protocol === 'wss:')
      ? url.href
      : DOUBAO_ASR_URL
  } catch {
    return DOUBAO_ASR_URL
  }
}

const PROTOCOL_VERSION_AND_HEADER_SIZE = 0b0001_0001

export const DoubaoMessageType = {
  fullClientRequest: 0b0001,
  audioOnlyRequest: 0b0010,
  fullServerResponse: 0b1001,
  serverError: 0b1111
} as const

const FLAG_NO_SEQUENCE = 0b0000
const FLAG_POSITIVE_SEQUENCE = 0b0001
const FLAG_LAST_NO_SEQUENCE = 0b0010
const FLAG_LAST_NEGATIVE_SEQUENCE = 0b0011

const SERIALIZATION_NONE = 0b0000
const SERIALIZATION_JSON = 0b0001
const COMPRESSION_GZIP = 0b0001

/** Only the new console's single key: sending App-Key/Access-Key alongside it makes the server reject the handshake. */
export function doubaoHandshakeHeaders(
  apiKey: string,
  resourceId: string,
  requestId: string = randomUUID()
): Record<string, string> {
  return {
    'X-Api-Key': apiKey,
    'X-Api-Resource-Id': resourceId,
    'X-Api-Request-Id': requestId,
    'X-Api-Sequence': '-1'
  }
}

async function frame(
  messageType: number,
  flags: number,
  serialization: number,
  payload: Buffer
): Promise<Buffer> {
  const body = await gzip(payload)
  const out = Buffer.alloc(8 + body.length)
  out[0] = PROTOCOL_VERSION_AND_HEADER_SIZE
  out[1] = (messageType << 4) | flags
  out[2] = (serialization << 4) | COMPRESSION_GZIP
  out[3] = 0
  out.writeUInt32BE(body.length, 4)
  body.copy(out, 8)
  return out
}

export function encodeDoubaoFullClientRequest(request: unknown): Promise<Buffer> {
  return frame(
    DoubaoMessageType.fullClientRequest,
    FLAG_NO_SEQUENCE,
    SERIALIZATION_JSON,
    Buffer.from(JSON.stringify(request), 'utf8')
  )
}

export function encodeDoubaoAudioRequest(pcm16: Buffer, last: boolean): Promise<Buffer> {
  return frame(
    DoubaoMessageType.audioOnlyRequest,
    last ? FLAG_LAST_NO_SEQUENCE : FLAG_NO_SEQUENCE,
    SERIALIZATION_NONE,
    pcm16
  )
}

export type DoubaoUtterance = { text: string; definite: boolean }

export type DoubaoServerMessage =
  | {
      type: 'response'
      sequence: number
      last: boolean
      text: string
      utterances: DoubaoUtterance[]
    }
  | { type: 'error'; code: number; message: string }

type DoubaoResponsePayload = {
  result?: {
    text?: unknown
    utterances?: unknown
  }
}

function readUtterances(value: unknown): DoubaoUtterance[] {
  if (!Array.isArray(value)) {
    return []
  }
  return value.flatMap((item: { text?: unknown; definite?: unknown } | null) =>
    item && typeof item.text === 'string'
      ? [{ text: item.text, definite: item.definite === true }]
      : []
  )
}

async function readPayload(data: Buffer, offset: number, compression: number): Promise<Buffer> {
  if (data.length < offset + 4) {
    throw new Error('Doubao frame is truncated')
  }
  const size = data.readUInt32BE(offset)
  const start = offset + 4
  if (data.length < start + size) {
    throw new Error('Doubao frame is truncated')
  }
  const raw = data.subarray(start, start + size)
  return compression === COMPRESSION_GZIP && raw.length > 0 ? await gunzip(raw) : raw
}

export async function decodeDoubaoServerMessage(data: Buffer): Promise<DoubaoServerMessage> {
  if (data.length < 4) {
    throw new Error('Doubao frame is truncated')
  }
  const headerBytes = (data[0] & 0x0f) * 4
  const messageType = data[1] >> 4
  const flags = data[1] & 0x0f
  const serialization = data[2] >> 4
  const compression = data[2] & 0x0f
  let offset = headerBytes

  if (messageType === DoubaoMessageType.serverError) {
    if (data.length < offset + 4) {
      throw new Error('Doubao frame is truncated')
    }
    const code = data.readUInt32BE(offset)
    const message = (await readPayload(data, offset + 4, compression)).toString('utf8')
    return { type: 'error', code, message }
  }
  if (messageType !== DoubaoMessageType.fullServerResponse) {
    throw new Error(`Unexpected Doubao message type ${messageType}`)
  }

  let sequence = 0
  if (flags === FLAG_POSITIVE_SEQUENCE || flags === FLAG_LAST_NEGATIVE_SEQUENCE) {
    if (data.length < offset + 4) {
      throw new Error('Doubao frame is truncated')
    }
    sequence = data.readInt32BE(offset)
    offset += 4
  }
  const payload = await readPayload(data, offset, compression)
  const parsed: DoubaoResponsePayload =
    serialization === SERIALIZATION_JSON && payload.length > 0
      ? JSON.parse(payload.toString('utf8'))
      : {}
  return {
    type: 'response',
    sequence,
    last: flags === FLAG_LAST_NO_SEQUENCE || flags === FLAG_LAST_NEGATIVE_SEQUENCE || sequence < 0,
    text: typeof parsed.result?.text === 'string' ? parsed.result.text : '',
    utterances: readUtterances(parsed.result?.utterances)
  }
}
