import { transferPercent } from '../../../../src/shared/transfer-progress/transfer-words'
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

export type DownloadProgress = { bytes: number; total: number; percent: number }

export function downloadProgress({ bytes, total }: FileProgress): DownloadProgress {
  return { bytes, total, percent: transferPercent(bytes, total) }
}

export type DownloadState =
  | {
      status: 'running'
      phase?: FileProgress['state']
      progress?: DownloadProgress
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
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      const sample = await sharer.progress(target).catch(() => undefined)
      if (controller.signal.aborted || !sample) {
        return
      }
      update({ status: 'running', phase: sample.state, progress: downloadProgress(sample) })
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
