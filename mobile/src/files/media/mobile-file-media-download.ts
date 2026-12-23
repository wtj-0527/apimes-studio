import * as z from 'zod'
import { salvagedOptional } from '../../../../src/shared/validation/zod-salvage'
import { translate } from '../../i18n/mobile-i18n'
import { bindDeferredRpcOperation, defineRpcOperation } from '../../transport/rpc/rpc-operation'
import { rpcResultVariant } from '../../transport/rpc/rpc-operation-result-reader'
import type { MobileFilePreviewRpcSender } from '../preview/mobile-file-preview-operations'
import type { MobileWorktreeFileMedia } from './mobile-file-media'
import type { MobileTerminalArtifactPreviewSource } from '../terminal-artifacts/mobile-terminal-artifact-grant-refresh'
import type { RpcFailure } from '../../transport/rpc/rpc-wire-types'
import type { SendRequestOptions } from '../../transport/rpc/unvalidated-rpc-request-port'
import { isMobileMethodUnavailableError } from '../../transport/rpc/mobile-method-unavailable'
import { assertChunkMatchesRequest, decodeChunkBase64 } from './mobile-media-chunk-bytes'
import { expectFileChunkBinaryReply } from '../../transport/rpc/file-chunk-binary-inbox'
import { readChunksInWindow } from './mobile-media-chunk-window'

export const MOBILE_MEDIA_CHUNK_BYTES = 384 * 1024
export const MOBILE_MEDIA_MAX_BYTES = 256 * 1024 * 1024
// Chunks in flight at once: over a 300 ms relay round trip one at a time caps near 1 MB/s.
export const MOBILE_MEDIA_DOWNLOAD_WINDOW = 4
const CHUNK_TIMEOUT_MS = 30_000
// A binary chunk frame precedes its JSON reply on the same socket; this only covers a reordering hop.
const BINARY_FRAME_GRACE_MS = 5_000

const mediaStatSchema = z.looseObject({
  size: z.number().int().nonnegative(),
  isDirectory: z.boolean(),
  mtime: z.number().finite(),
  ctime: z.number().finite().optional()
})

const mediaChunkSchema = z.looseObject({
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

export type MobileMediaDownloadTarget =
  | Pick<MobileWorktreeFileMedia, 'worktreeId' | 'relativePath'>
  | { source: 'terminalArtifact'; artifact: MobileTerminalArtifactPreviewSource }

export type MobileMediaSink = {
  append(bytes: Uint8Array): void | Promise<void>
  finish(): string
  dispose(): void
}

// Typed so the shell can tell the page an update is needed; retrying cannot help.
export class MobileMediaHostOutdatedError extends Error {
  constructor() {
    super('Update Orca on your desktop to preview media files on mobile')
    this.name = 'MobileMediaHostOutdatedError'
  }
}

// Typed so the shell can name the limit to the page; retrying cannot help.
export class MobileMediaTooLargeError extends Error {
  constructor(
    message = translate(
      'files.mediaPreview.tooLarge',
      'Files larger than {{max}} MB cannot be previewed on mobile',
      { max: Math.round(MOBILE_MEDIA_MAX_BYTES / (1024 * 1024)) }
    )
  ) {
    super(message)
    this.name = 'MobileMediaTooLargeError'
  }
}

export type MobileMediaStat = {
  size: number
  mtime: number
  ctime?: number
}

export type MobileMediaDownloadOptions = {
  /** A file being shared may be empty; a preview has nothing to play then. */
  allowEmpty?: boolean
  /** Error text shown when the file is empty or a directory (defaults to media wording). */
  emptyMessage?: string
  /** Return an already-staged URI when stat proves the remote file has not changed. */
  reuseCached?: (stat: MobileMediaStat) => string | null | Promise<string | null>
  /** Report the verified final stat right before returning a newly downloaded URI. */
  onCompletedStat?: (stat: MobileMediaStat) => void
  /** Cap below the 256 MB media ceiling (e.g. chunked image previews). */
  maxBytes?: number
  /** Observe each decoded chunk before finish, e.g. to validate raster image headers. */
  onChunk?: (bytes: Uint8Array) => void
  /** Run after all chunks are written and verified, before finish() exposes the URI. */
  beforeFinish?: () => void
  /** Renew a stale terminal-artifact grant when stat refuses it. */
  refreshTerminalArtifactSource?: (
    source: MobileTerminalArtifactPreviewSource,
    refusal: RpcFailure['error'],
    signal?: AbortSignal
  ) => Promise<MobileTerminalArtifactPreviewSource | null>
}

export const artifactParams = (artifact: MobileTerminalArtifactPreviewSource) => ({
  worktree: `id:${artifact.worktreeId}`,
  absolutePath: artifact.absolutePath,
  grantId: artifact.grantId
})

/** Stats a media target, renewing a stale terminal-artifact grant once; returns the target the stat used. */
export async function statMobileMediaTarget(
  client: MobileFilePreviewRpcSender,
  target: MobileMediaDownloadTarget,
  options: SendRequestOptions,
  refreshTerminalArtifactSource?: MobileMediaDownloadOptions['refreshTerminalArtifactSource']
) {
  const requestStat = (current: MobileMediaDownloadTarget) =>
    'artifact' in current
      ? terminalArtifactStatRead.request(client, artifactParams(current.artifact), options)
      : statRead.request(
          client,
          { worktree: `id:${current.worktreeId}`, relativePath: current.relativePath },
          options
        )
  let active = target
  let reply = await requestStat(active)
  if (!reply.ok && 'artifact' in active && refreshTerminalArtifactSource) {
    const refreshed = await refreshTerminalArtifactSource(
      active.artifact,
      reply.error,
      options.signal
    )
    if (refreshed && !options.signal?.aborted) {
      active = { source: 'terminalArtifact', artifact: refreshed }
      reply = await requestStat(active)
    }
  }
  if (!reply.ok && isMobileMethodUnavailableError(reply.error.code, reply.error.message)) {
    throw new MobileMediaHostOutdatedError()
  }
  const stat =
    'artifact' in active ? terminalArtifactStatRead.interpret(reply) : statRead.interpret(reply)
  return { stat, target: active }
}

export async function downloadMobileFileMedia(
  client: MobileFilePreviewRpcSender,
  media: MobileMediaDownloadTarget,
  sink: MobileMediaSink | (() => MobileMediaSink),
  signal: AbortSignal,
  onProgress: (bytes: number, total: number) => void,
  download: MobileMediaDownloadOptions = {}
): Promise<string> {
  const options = { failWhenDisconnected: true, timeoutMs: CHUNK_TIMEOUT_MS, signal }
  let activeArtifact =
    'source' in media && media.source === 'terminalArtifact' ? media.artifact : null
  const worktreeParams =
    activeArtifact === null && 'relativePath' in media
      ? { worktree: `id:${media.worktreeId}`, relativePath: media.relativePath }
      : null
  // Each chunk waits behind the others in flight, so its timeout grows with the window.
  const chunkOptions = { ...options, timeoutMs: CHUNK_TIMEOUT_MS * MOBILE_MEDIA_DOWNLOAD_WINDOW }
  const requestChunk = (offset: number, length: number, binaryReplyId: number | undefined) => {
    const range =
      binaryReplyId === undefined ? { offset, length } : { offset, length, binaryReplyId }
    return activeArtifact
      ? terminalArtifactChunkRead.request(
          client,
          { ...artifactParams(activeArtifact), ...range },
          chunkOptions
        )
      : chunkRead.request(client, { ...worktreeParams!, ...range }, chunkOptions)
  }
  const interpretChunk = (reply: Awaited<ReturnType<typeof requestChunk>>) =>
    activeArtifact ? terminalArtifactChunkRead.interpret(reply) : chunkRead.interpret(reply)
  // Off after one binary reply goes missing (e.g. a hop that drops the frame): base64 still works.
  let binaryReplies = true
  const readChunkBytes = async (
    offset: number,
    length: number,
    size: number
  ): Promise<Uint8Array> => {
    const slot = binaryReplies ? expectFileChunkBinaryReply() : null
    try {
      const reply = await requestChunk(offset, length, slot?.replyId)
      if (!reply.ok && isMobileMethodUnavailableError(reply.error.code, reply.error.message)) {
        throw new MobileMediaHostOutdatedError()
      }
      const chunk = interpretChunk(reply)
      checkDownloadActive(signal)
      let bytes: Uint8Array
      if (chunk.contentBase64 !== undefined) {
        bytes = decodeChunkBase64(chunk.contentBase64)
      } else if (slot && chunk.binaryReplyId === slot.replyId) {
        try {
          bytes = await slot.take(BINARY_FRAME_GRACE_MS, signal)
        } catch {
          checkDownloadActive(signal)
          binaryReplies = false
          return await readChunkBytes(offset, length, size)
        }
      } else {
        throw new Error('File chunk reply has no content')
      }
      assertChunkMatchesRequest(bytes, chunk, { offset, length, size })
      return bytes
    } finally {
      slot?.release()
    }
  }

  let activeSink: MobileMediaSink | null = typeof sink === 'function' ? null : sink
  let finished = false
  const disposeActiveSink = () => {
    if (!finished && activeSink) {
      activeSink.dispose()
      activeSink = null
    }
  }
  signal.addEventListener('abort', disposeActiveSink, { once: true })
  try {
    checkDownloadActive(signal)
    const opened = await statMobileMediaTarget(
      client,
      media,
      options,
      download.refreshTerminalArtifactSource
    )
    activeArtifact = 'artifact' in opened.target ? opened.target.artifact : null
    const { stat } = opened
    checkDownloadActive(signal)
    if (stat.isDirectory || (stat.size === 0 && !download.allowEmpty)) {
      throw new Error(
        download.emptyMessage ??
          translate('files.mediaPreview.noPlayableMedia', 'This file has no playable media')
      )
    }
    const maxBytes = download.maxBytes ?? MOBILE_MEDIA_MAX_BYTES
    if (stat.size > maxBytes) {
      throw new MobileMediaTooLargeError(
        maxBytes === MOBILE_MEDIA_MAX_BYTES
          ? undefined
          : translate(
              'files.mediaPreview.tooLarge',
              'Files larger than {{max}} MB cannot be previewed on mobile',
              { max: Math.round(maxBytes / (1024 * 1024)) }
            )
      )
    }
    const cachedUri = await download.reuseCached?.({
      size: stat.size,
      mtime: stat.mtime,
      ctime: stat.ctime
    })
    checkDownloadActive(signal)
    if (cachedUri !== null && cachedUri !== undefined) {
      finished = true
      return cachedUri
    }
    if (activeSink === null && typeof sink === 'function') {
      activeSink = sink()
      checkDownloadActive(signal)
    }
    if (activeSink === null) {
      throw new Error('Media sink is unavailable')
    }
    await readChunksInWindow({
      size: stat.size,
      signal,
      chunkBytes: MOBILE_MEDIA_CHUNK_BYTES,
      window: MOBILE_MEDIA_DOWNLOAD_WINDOW,
      readChunk: (offset, length) => readChunkBytes(offset, length, stat.size),
      onBytes: (bytes, end) => {
        download.onChunk?.(bytes)
        activeSink!.append(bytes)
        onProgress(end, stat.size)
      }
    })
    const { stat: latest } = await statMobileMediaTarget(client, opened.target, options)
    checkDownloadActive(signal)
    if (
      latest.isDirectory ||
      latest.size !== stat.size ||
      latest.mtime !== stat.mtime ||
      (stat.ctime !== undefined && latest.ctime !== stat.ctime)
    ) {
      throw new Error('File changed during download. Retry the preview')
    }
    download.beforeFinish?.()
    download.onCompletedStat?.({ size: latest.size, mtime: latest.mtime, ctime: latest.ctime })
    const uri = activeSink.finish()
    finished = true
    return uri
  } catch (error) {
    disposeActiveSink()
    throw error
  } finally {
    signal.removeEventListener('abort', disposeActiveSink)
  }
}

function checkDownloadActive(signal: AbortSignal): void {
  if (signal.aborted) {
    throw new Error('Media download cancelled')
  }
}
