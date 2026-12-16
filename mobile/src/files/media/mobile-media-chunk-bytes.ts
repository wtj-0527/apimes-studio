import { decodeCanonicalBase64Bytes } from '../../transport/encryption/base64-byte-codec'
import { pairedE2EENativeCodec } from '../../transport/encryption/paired-e2ee-native-codec'

export function decodeChunkBase64(value: string): Uint8Array {
  const native = pairedE2EENativeCodec()
  const bytes = native ? native.decodeBase64(value) : decodeCanonicalBase64Bytes(value)
  if (!bytes) {
    throw new Error('File chunk is not valid base64')
  }
  return bytes
}

/** A reply that disagrees with its own request or the stat'd size means the file changed. */
export function assertChunkMatchesRequest(
  bytes: Uint8Array,
  chunk: { bytesRead: number; eof: boolean },
  request: { offset: number; length: number; size: number }
): void {
  if (
    bytes.byteLength !== chunk.bytesRead ||
    chunk.bytesRead === 0 ||
    chunk.bytesRead > request.length ||
    (chunk.eof && request.offset + chunk.bytesRead !== request.size)
  ) {
    throw new Error('File changed during download. Retry the preview')
  }
}
