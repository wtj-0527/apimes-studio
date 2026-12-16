import type { RuntimeFileReadChunkResult } from './runtime-file-read'

/**
 * A byte-range read answered as raw bytes: the phone names a reply id in `binaryReplyId`, the host
 * sends the chunk as one binary frame tagged with it, then a JSON reply without `contentBase64`.
 * Hosts that predate it ignore the param and answer base64 as before, so the reply's shape is the
 * negotiation.
 */
export const FILE_CHUNK_BINARY_REPLY_FIELD = 'binaryReplyId' as const

// Clear of compressed (0x7a), terminal (0x74), screencast (0x62), download copy (0x64), channel
// (0x6d), tunnel (0x6e) and Jira image (0x6a) frames.
const FILE_CHUNK_KIND = 0x66
const FILE_CHUNK_VERSION = 1
export const FILE_CHUNK_BINARY_HEADER_BYTES = 8

export type FileChunkBinaryReplyResult = Omit<RuntimeFileReadChunkResult, 'contentBase64'> & {
  binaryReplyId: number
}

export function isFileChunkBinaryReplyId(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 0xffffffff
}

export function encodeFileChunkBinaryReply(
  replyId: number,
  payload: Uint8Array<ArrayBufferLike>
): Uint8Array<ArrayBuffer> {
  if (!isFileChunkBinaryReplyId(replyId)) {
    throw new RangeError('File chunk reply ids run from 1 to 2^32-1.')
  }
  const frame = new Uint8Array(FILE_CHUNK_BINARY_HEADER_BYTES + payload.byteLength)
  const view = new DataView(frame.buffer)
  view.setUint8(0, FILE_CHUNK_KIND)
  view.setUint8(1, FILE_CHUNK_VERSION)
  view.setUint32(4, replyId, true)
  frame.set(payload, FILE_CHUNK_BINARY_HEADER_BYTES)
  return frame
}

/** Whether bytes lead like a file chunk frame, so other routers never see one, well-formed or not. */
export function isFileChunkBinaryReplyKind(bytes: Uint8Array<ArrayBufferLike>): boolean {
  return bytes[0] === FILE_CHUNK_KIND
}

/** Null for anything that isn't a well-formed file chunk frame. The payload is a view, not a copy. */
export function decodeFileChunkBinaryReply(
  bytes: Uint8Array<ArrayBufferLike>
): { replyId: number; payload: Uint8Array<ArrayBufferLike> } | null {
  if (
    bytes.byteLength < FILE_CHUNK_BINARY_HEADER_BYTES ||
    bytes[0] !== FILE_CHUNK_KIND ||
    bytes[1] !== FILE_CHUNK_VERSION ||
    bytes[2] !== 0 ||
    bytes[3] !== 0
  ) {
    return null
  }
  const replyId = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(4, true)
  if (!isFileChunkBinaryReplyId(replyId)) {
    return null
  }
  return { replyId, payload: bytes.subarray(FILE_CHUNK_BINARY_HEADER_BYTES) }
}
