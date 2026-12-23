import * as z from 'zod'
import { salvagedOptional } from '../../../../src/shared/validation/zod-salvage'

import { bindDeferredRpcOperation, defineRpcOperation } from '../../transport/rpc/rpc-operation'
import { rpcResultVariant } from '../../transport/rpc/rpc-operation-result-reader'

export const MOBILE_MEDIA_CHUNK_BYTES = 384 * 1024
export const mediaStatSchema = z.looseObject({
  size: z.number().int().nonnegative(),
  isDirectory: z.boolean(),
  mtime: z.number().finite(),
  ctime: z.number().finite().optional()
})
export const mediaChunkSchema = z.looseObject({
  // Absent when the bytes came as a binary frame (hosts that read binaryReplyId).
  contentBase64: z
    .string()
    .max((MOBILE_MEDIA_CHUNK_BYTES * 4) / 3)
    .optional(),
  binaryReplyId: z.number().int().optional(),
  bytesRead: z.number().int().min(0).max(MOBILE_MEDIA_CHUNK_BYTES),
  eof: z.boolean(),
  size: salvagedOptional('size', z.number().int().nonnegative()),
  mtime: salvagedOptional('mtime', z.number().finite()),
  ctime: salvagedOptional('ctime', z.number().finite())
})
export const statRead = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'files.media-preview-stat',
    method: 'files.stat',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('media-file-stat', mediaStatSchema)
  })
)
export const chunkRead = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'files.media-preview-chunk',
    method: 'files.readChunk',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('media-file-chunk', mediaChunkSchema)
  })
)
export const terminalArtifactStatRead = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'files.terminal-artifact-media-stat',
    method: 'files.statTerminalArtifact',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('media-file-stat', mediaStatSchema)
  })
)
export const terminalArtifactChunkRead = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'files.terminal-artifact-media-chunk',
    method: 'files.readTerminalArtifactChunk',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('media-file-chunk', mediaChunkSchema)
  })
)
