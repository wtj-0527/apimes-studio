import {
  filePreviewForPath,
  isRasterImagePath
} from '../../../../src/shared/file-preview/file-preview-kind'
import { nativeChatAttachmentPreviewKind } from '../../../../src/shared/native-chat/attachments/native-chat-attachment-preview-kind'
import { isOfficeDocumentMime, mobileFileMediaMime } from '../media/mobile-file-media'
import type { FileProgress, FileSharer } from '../../platform/file-sharing/file-sharer-contract'

export function attachmentKind(path: string) {
  if (/\.apk$/i.test(path)) {
    return 'download'
  }
  const kind = nativeChatAttachmentPreviewKind(path)
  if (filePreviewForPath(path)?.mimeType === 'image/svg+xml') {
    return 'text'
  }
  if (kind === 'none' && isOfficeDocumentMime(mobileFileMediaMime(path) ?? '')) {
    return 'office'
  }
  return kind === 'none' || (kind === 'image' && !isRasterImagePath(path)) ? 'download' : kind
}

export function measureProgress(
  current: FileProgress,
  previous: { bytes: number; time: number },
  time: number
) {
  const elapsed = time - previous.time
  return {
    ...current,
    percent: current.total ? Math.floor((current.bytes * 100) / current.total) : 0,
    speed:
      elapsed > 0 ? Math.max(0, Math.round(((current.bytes - previous.bytes) * 1000) / elapsed)) : 0
  }
}

export type DownloadState =
  | { status: 'running'; progress?: ReturnType<typeof measureProgress> }
  | { status: 'failed'; error: unknown }
  | { status: 'cancelled' | 'done' }

export function attachmentDownload(
  sharer: FileSharer,
  path: string,
  update: (state: DownloadState) => void
) {
  let active: AbortController | null = null
  function cancel() {
    if (!active) {
      return
    }
    active.abort()
    active = null
    sharer.cancel()
    update({ status: 'cancelled' })
  }
  async function start() {
    if (active) {
      return
    }
    const controller = new AbortController()
    active = controller
    update({ status: 'running' })
    let previous = { bytes: 0, time: Date.now() }
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      const sample = await sharer.progress().catch(() => undefined)
      if (controller.signal.aborted || !sample) {
        return
      }
      const time = Date.now()
      update({ status: 'running', progress: measureProgress(sample, previous, time) })
      previous = { bytes: sample.bytes, time }
    }
    const schedule = () => {
      timer = setTimeout(() => {
        void poll().then(() => {
          if (!controller.signal.aborted) {
            schedule()
          }
        })
      }, 500)
    }
    schedule()
    controller.signal.addEventListener('abort', () => clearTimeout(timer))
    try {
      await sharer.share({ attachmentPath: path })
      if (!controller.signal.aborted) {
        update({ status: 'done' })
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        update({ status: 'failed', error })
      }
    } finally {
      controller.abort()
      if (active === controller) {
        active = null
      }
    }
  }
  return { start, cancel }
}
