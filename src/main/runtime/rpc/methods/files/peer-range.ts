import { createHash } from 'node:crypto'
import type { RpcContext } from '../../core'
import { loadP2pDiagnosticsPort } from '../../../../apimes/p2p/p2p-diagnostics-port'
import { ownerPhoneId } from '../apimes-p2p-diagnostics'

export async function peerRange<T extends { contentBase64: string; bytesRead: number }>(
  ctx: RpcContext,
  range: { sessionId: string; id: number } | undefined,
  chunk: T
) {
  if (!range || !ctx.connectionId || !chunk.bytesRead || chunk.bytesRead > 384 * 1024) {
    return null
  }
  const device = ownerPhoneId(ctx)
  if (!device || ctx.signal?.aborted) {
    return null
  }
  const port = await loadP2pDiagnosticsPort().catch(() => null)
  if (
    ctx.signal?.aborted ||
    !(await port
      ?.send?.(device, ctx.connectionId, range.sessionId, range.id, chunk.contentBase64)
      .catch(() => false))
  ) {
    return null
  }
  const { contentBase64, ...metadata } = chunk
  return {
    ...metadata,
    peerDigest: createHash('sha256').update(contentBase64, 'base64').digest('hex')
  }
}
