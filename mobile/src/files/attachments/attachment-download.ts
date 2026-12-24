import {
  createDownloadReadout,
  measureProgress
} from '../../../../src/shared/attachment-text/download-progress'
export { measureProgress }
import {
  filePreviewForPath,
  isRasterImagePath
} from '../../../../src/shared/file-preview/file-preview-kind'
import { nativeChatAttachmentPreviewKind } from '../../../../src/shared/native-chat/attachments/native-chat-attachment-preview-kind'
import { isOfficeDocumentMime, mobileFileMediaMime } from '../media/mobile-file-media'
import {
  FileShareCancelledError,
  type FileProgress,
  type FileSharer
} from '../../platform/file-sharing/file-sharer-contract'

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

export type DownloadState =
  | {
      status: 'running'
      phase?: FileProgress['state']
      progress?: ReturnType<typeof measureProgress>
    }
  | { status: 'failed'; error: unknown }
  | { status: 'cancelled' | 'done' }

/** A chat attachment by its store path, or a workspace file to keep on the phone. */
export type DownloadTarget = string | { worktreeId: string; relativePath: string }

export function attachmentDownload(
  sharer: FileSharer,
  target: DownloadTarget,
  update: (state: DownloadState) => void
) {
  let active: AbortController | null = null
  function cancel() {
    if (!active) {
      return
    }
    active.abort()
    active = null
    sharer.cancel(target)
    update({ status: 'cancelled' })
  }
  async function start() {
    if (active) {
      return
    }
    const controller = new AbortController()
    active = controller
    update({ status: 'running' })
    // A recent-window speed held for a second, so the figures read instead of jumping per poll.
    const readout = createDownloadReadout(Date.now)
    readout(0, 0)
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      const sample = await sharer.progress(target).catch(() => undefined)
      if (controller.signal.aborted || !sample) {
        return
      }
      const progress = readout(sample.bytes, sample.total)
      if (progress) {
        update({ status: 'running', phase: sample.state, progress })
      }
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
      await sharer.share(
        typeof target === 'string' ? { attachmentPath: target } : { ...target, save: true }
      )
      if (!controller.signal.aborted) {
        update({ status: 'done' })
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        update(
          error instanceof FileShareCancelledError
            ? { status: 'cancelled' }
            : { status: 'failed', error }
        )
      }
    } finally {
      controller.abort()
      if (active === controller) {
        active = null
      }
    }
  }
  return {
    start,
    cancel,
    detach: () => {
      active?.abort()
      active = null
    }
  }
}
