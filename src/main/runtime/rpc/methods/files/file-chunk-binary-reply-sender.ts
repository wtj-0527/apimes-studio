import {
  encodeFileChunkBinaryReply,
  type FileChunkBinaryReplyResult
} from '../../../../../shared/file-content/file-chunk-binary-reply'
import type { RuntimeFileReadChunkResult } from '../../../../../shared/file-content/runtime-file-read'
import type { RpcBinarySender } from '../../transports/rpc-binary-sender'

/** Sends a chunk as raw bytes when the caller asked and this connection carries binary; else base64. */
export function replyFileChunk(
  chunk: RuntimeFileReadChunkResult,
  binaryReplyId: number | undefined,
  sendBinary: RpcBinarySender | undefined,
  method: string
): RuntimeFileReadChunkResult | FileChunkBinaryReplyResult {
  if (binaryReplyId === undefined || !sendBinary) {
    return chunk
  }
  const bytes = Buffer.from(chunk.contentBase64, 'base64')
  const sent = sendBinary(encodeFileChunkBinaryReply(binaryReplyId, bytes), { method })
  if (sent === false || sent === 'backlogged') {
    return chunk
  }
  return { binaryReplyId, bytesRead: chunk.bytesRead, eof: chunk.eof }
}
