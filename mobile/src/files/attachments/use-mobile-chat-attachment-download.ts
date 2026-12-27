import { useEffect, useRef, useState } from 'react'
import { useFileSharer } from '../../platform/file-sharing/file-sharer'
import { savedMediaReader } from './saved-media-reader'
import { useRetryOnReadyResource } from '../preview/use-mobile-file-preview-load'
import {
  assertMobileImagePreviewWithinLimits,
  createMobileMediaSink
} from '../media/mobile-media-preview-cache'
import {
  isProgressiveMp4Candidate,
  prepareProgressiveMp4Stream,
  type MobileProgressiveMediaStream
} from '../media/mobile-progressive-media-source'
import {
  TEXT_ATTACHMENT_HOST_UPDATE_ERROR,
  type useMobileChatAttachmentReader
} from './mobile-chat-attachment-read'
import {
  attachmentBase64Ranges,
  AttachmentOverSizeLimitError
} from '../../../../src/shared/agent-session/agent-session-attachment-paged-read'
import { attachmentTextChunkSchema } from '../../../../src/shared/attachment-text/attachment-text-source'
import { MAX_FILE_RANGE_READ_BYTES } from '../../../../src/shared/file-content/file-range-read'
import { RASTER_IMAGE_PREVIEW_HEADER_MAX_BYTES } from '../../../../src/shared/file-preview/raster-image-preview-limits'
import { AGENT_SESSION_ATTACHMENT_MAX_BYTES } from '../../../../src/shared/agent-session/agent-session-attachments'
import type { attachmentKind } from './attachment-download'
import { decodeCanonicalBase64Bytes } from '../../transport/encryption/base64-byte-codec'

const ATTACHMENT_RANGE_CHUNK_BYTES = Math.floor(MAX_FILE_RANGE_READ_BYTES / 3) * 3

type AttachmentKind = ReturnType<typeof attachmentKind>

type State =
  | { status: 'loading'; bytes: number; total: number }
  | { status: 'ready'; uri?: string; stream?: MobileProgressiveMediaStream; size: number }
  /** Can't be streamed, and nobody asked for the whole file yet. */
  | { status: 'held' }
  | { status: 'error'; error: unknown }

function isSettledChatAttachmentState(state: State): boolean {
  return (
    state.status === 'ready' ||
    state.status === 'held' ||
    (state.status === 'error' && state.error instanceof AttachmentOverSizeLimitError)
  )
}

/** The kinds this phone shows itself; the rest open in a viewer or on the computer. */
export function isPhoneViewableAttachment(kind: AttachmentKind): boolean {
  return kind === 'image' || kind === 'audio' || kind === 'video'
}

/** Downloads or streams a chat attachment, starting again on a retry or when the connection returns. */
export function useMobileChatAttachmentDownload({
  read,
  ready,
  path,
  kind,
  mimeType,
  holdWhole = false
}: {
  read: ReturnType<typeof useMobileChatAttachmentReader>
  ready: boolean
  path: string
  kind: AttachmentKind
  mimeType: string
  /** Stream only: a file that must be read whole waits as `held` until this turns false. */
  holdWhole?: boolean
}) {
  const viewable = isPhoneViewableAttachment(kind)
  const [attempt, setAttempt] = useState(0)
  const [fullDownloadPath, setFullDownloadPath] = useState<string | null>(null)
  const fallbackSeedRef = useRef<{
    path: string
    size: number
    snapshot: string
    firstBytes: Uint8Array
    cached: boolean
  } | null>(null)
  const forceFullDownload = fullDownloadPath === path
  const [state, setState] = useState<State>({ status: 'loading', bytes: 0, total: 0 })
  const sharer = useFileSharer()
  const savedRead = useRef(sharer?.readSavedMedia)
  const readRef = useRef(read)
  const readyRef = useRef(ready)
  useEffect(() => {
    savedRead.current = sharer?.readSavedMedia
    readRef.current = read
    readyRef.current = ready
  })
  // Keep downloaded attachments across drops; retry when connected again if the load did not settle.
  useRetryOnReadyResource(
    ready && viewable ? read : null,
    isSettledChatAttachmentState(state),
    () => setAttempt((value) => value + 1)
  )
  useEffect(() => {
    if (!viewable) {
      return
    }
    setState({ status: 'loading', bytes: 0, total: 0 })
    const local = kind === 'audio' || kind === 'video' ? savedRead.current : undefined
    if (!readyRef.current && !local) {
      return
    }
    const controller = new AbortController()
    const sink = createMobileMediaSink(path, mimeType)
    let activeStream: MobileProgressiveMediaStream | null = null
    const reader = savedMediaReader(
      local,
      (request, signal) => readRef.current(request, signal),
      () => readyRef.current,
      forceFullDownload && fallbackSeedRef.current?.cached === true
    )
    const activeRead = reader.read
    void (async () => {
      const ATTACHMENT_CHANGED_ERROR = 'Attachment changed while it was loading.'
      const readSnapshotChunk = async (
        snapshot: string,
        offset: number,
        length: number,
        signal: AbortSignal
      ): Promise<Uint8Array> => {
        const reply = attachmentTextChunkSchema.parse(
          await activeRead({ path, offset, length, expectedSnapshot: snapshot }, signal)
        )
        const bytes = decodeCanonicalBase64Bytes(reply.contentBase64)
        if (
          reply.snapshot !== snapshot ||
          !bytes ||
          bytes.byteLength !== reply.bytesRead ||
          reply.bytesRead !== length
        ) {
          throw new Error(ATTACHMENT_CHANGED_ERROR)
        }
        return bytes
      }
      const finishFromSnapshot = async (
        snapshot: string,
        totalSize: number,
        initialBytes: Uint8Array
      ): Promise<{ uri: string; size: number } | null> => {
        sink.append(initialBytes)
        let offset = initialBytes.byteLength
        if (!controller.signal.aborted) {
          setState({ status: 'loading', bytes: offset, total: totalSize })
        }
        while (offset < totalSize) {
          controller.signal.throwIfAborted()
          const length = Math.min(ATTACHMENT_RANGE_CHUNK_BYTES, totalSize - offset)
          const bytes = await readSnapshotChunk(snapshot, offset, length, controller.signal)
          sink.append(bytes)
          offset += bytes.byteLength
          if (!controller.signal.aborted) {
            setState({ status: 'loading', bytes: offset, total: totalSize })
          }
        }
        return controller.signal.aborted ? null : { uri: sink.finish(), size: totalSize }
      }
      const savedSeed = fallbackSeedRef.current
      fallbackSeedRef.current = null
      if (forceFullDownload && savedSeed && savedSeed.path === path) {
        if (holdWhole) {
          fallbackSeedRef.current = savedSeed
          return { held: true as const }
        }
        return finishFromSnapshot(savedSeed.snapshot, savedSeed.size, savedSeed.firstBytes)
      }
      if (
        !forceFullDownload &&
        (kind === 'video' || kind === 'audio') &&
        isProgressiveMp4Candidate(mimeType)
      ) {
        let firstRead: { snapshot: string; size: number; firstBytes: Uint8Array } | null = null
        let stream: MobileProgressiveMediaStream | null = null
        try {
          // First read learns size + snapshot and fetches chunk 0 in one round trip (no 1-byte probe).
          const first = attachmentTextChunkSchema.parse(
            await activeRead(
              { path, offset: 0, length: ATTACHMENT_RANGE_CHUNK_BYTES },
              controller.signal
            )
          )
          if (first.size > AGENT_SESSION_ATTACHMENT_MAX_BYTES) {
            throw new AttachmentOverSizeLimitError()
          }
          const firstBytes = decodeCanonicalBase64Bytes(first.contentBase64)
          const expectedFirstBytes = Math.min(ATTACHMENT_RANGE_CHUNK_BYTES, first.size)
          if (
            !firstBytes ||
            firstBytes.byteLength !== first.bytesRead ||
            first.bytesRead !== expectedFirstBytes ||
            first.eof !== (first.bytesRead === first.size)
          ) {
            throw new Error('Unreadable attachment reply. Try again.')
          }
          if (controller.signal.aborted) {
            return null
          }
          if (first.eof) {
            sink.append(firstBytes)
            return { uri: sink.finish(), size: first.size }
          }
          firstRead = { snapshot: first.snapshot, size: first.size, firstBytes }
          setState({ status: 'loading', bytes: first.bytesRead, total: first.size })
          stream = await prepareProgressiveMp4Stream({
            fileSize: first.size,
            chunkSize: ATTACHMENT_RANGE_CHUNK_BYTES,
            initialChunk0: firstBytes,
            signal: controller.signal,
            readChunk: (offset, length, signal) =>
              readSnapshotChunk(first.snapshot, offset, length, signal)
          })
        } catch (probeError: unknown) {
          const msg = probeError instanceof Error ? probeError.message : ''
          if (
            controller.signal.aborted ||
            !firstRead ||
            msg === TEXT_ATTACHMENT_HOST_UPDATE_ERROR ||
            msg === ATTACHMENT_CHANGED_ERROR
          ) {
            throw probeError
          }
          stream = null
        }
        if (controller.signal.aborted) {
          stream?.dispose()
          return null
        }
        if (stream && firstRead) {
          fallbackSeedRef.current = { path, cached: reader.fromCache(), ...firstRead }
          activeStream = stream
          return { stream, size: firstRead.size }
        }
        if (firstRead) {
          if (holdWhole) {
            return { held: true as const }
          }
          return finishFromSnapshot(firstRead.snapshot, firstRead.size, firstRead.firstBytes)
        }
      }
      if (holdWhole) {
        return { held: true as const }
      }
      // An image's dimensions sit in its first bytes; only those are kept to check them.
      const header: Uint8Array[] = []
      let headerBytes = 0
      let size = 0
      // Each range is decoded and handed on as it arrives; no whole-file base64 is ever held.
      for await (const range of attachmentBase64Ranges(
        (request) => activeRead(request, controller.signal),
        path,
        AGENT_SESSION_ATTACHMENT_MAX_BYTES,
        { concurrency: 2, slowRangeMs: 4_000 }
      )) {
        const bytes = decodeCanonicalBase64Bytes(range.base64)
        if (!bytes) {
          throw new Error('Unreadable attachment reply. Try again.')
        }
        sink.append(bytes)
        if (kind === 'image' && headerBytes < RASTER_IMAGE_PREVIEW_HEADER_MAX_BYTES) {
          header.push(bytes)
          headerBytes += bytes.length
        }
        size = range.size
        if (!controller.signal.aborted) {
          setState({ status: 'loading', bytes: range.offset, total: range.size })
        }
      }
      // The header must pass the preview pixel limit before the phone decodes the image.
      if (kind === 'image') {
        assertMobileImagePreviewWithinLimits(header, headerBytes, mimeType)
      }
      if (controller.signal.aborted) {
        return null
      }
      return { uri: sink.finish(), size }
    })().then(
      (ready) => {
        if (ready && !controller.signal.aborted) {
          setState('held' in ready ? { status: 'held' } : { status: 'ready', ...ready })
        }
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          setState({ status: 'error', error })
          // Releases the waiter of a range still in flight.
          controller.abort()
        }
        // Releases the collected bytes, also when the load was already aborted.
        sink.dispose()
      }
    )
    return () => {
      controller.abort()
      activeStream?.dispose()
      sink.dispose()
    }
  }, [attempt, forceFullDownload, holdWhole, kind, mimeType, path, viewable])

  return {
    state,
    attempt,
    setAttempt,
    fail: (error: unknown) => setState({ status: 'error', error }),
    downloadInFull: () => setFullDownloadPath(path)
  }
}
