import { useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import {
  attachmentBase64Ranges,
  AttachmentOverSizeLimitError
} from '../../../../../../shared/agent-session/agent-session-attachment-paged-read'
import { ITEM_FILE_MAX_MIB } from '../../../../../../shared/bots/item-file-limit'
import {
  createDownloadReadout,
  probeAttachmentSize
} from '../../../../../../shared/attachment-text/download-progress'
import { chatFileBaseName } from '../../../../../../shared/native-chat/attachments/chat-file-name'
import type { RuntimeClientTarget } from '../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { formatAttachmentPreviewError } from '../text/native-chat-text-attachment-error'
import { createChatAttachmentReader } from '../text/native-chat-text-attachment-read'
import { attachmentSaveChunks, saveNativeChatAttachment } from './native-chat-attachment-save'

export type BotFileDownloadState =
  | { status: 'idle' }
  | { status: 'running'; bytes: number; total: number; speed: number }
  /** `revision`: which edit of the chat's file the copy holds. */
  | { status: 'done'; savedPath: string | null; revision?: number }
  | { status: 'failed'; reason: string; detail: string }

const IDLE: BotFileDownloadState = { status: 'idle' }

// Module state, so a download keeps going and keeps its card's state while the transcript unmounts the row.
const states = new Map<string, BotFileDownloadState>()
/** `before`: what a cancelled download goes back to; an earlier saved copy stays offered. */
type DownloadJob = { controller: AbortController; before: BotFileDownloadState }
const jobs = new Map<string, DownloadJob>()
const listeners = new Set<() => void>()
const sizes = new Map<string, Promise<number | null>>()

// A chat on this computer names it as `local` or not at all.
function fileKey(path: string, target: RuntimeClientTarget | null): string {
  return JSON.stringify([path, target?.kind === 'environment' ? target : null])
}

function publish(path: string, state: BotFileDownloadState): void {
  states.set(path, state)
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useBotFileDownloadState(
  path: string,
  target: RuntimeClientTarget | null
): BotFileDownloadState {
  const key = fileKey(path, target)
  return useSyncExternalStore(subscribe, () => states.get(key) ?? IDLE)
}

/** The file's size from a one-byte read, once per file and host; null when the host can't say. */
export function botFileSize(
  path: string,
  target: RuntimeClientTarget | null,
  /** Tells one edit of the file from the next. */
  revision = 0
): Promise<number | null> {
  const key = JSON.stringify([fileKey(path, target), revision])
  let size = sizes.get(key)
  if (!size) {
    size = probeAttachmentSize(createChatAttachmentReader(target), path).catch(() => {
      sizes.delete(key)
      return null
    })
    sizes.set(key, size)
  }
  return size
}

function failure(error: unknown, remote: boolean): { reason: string; detail: string } {
  const detail = error instanceof Error ? error.message : String(error)
  if (remote && detail) {
    const reason = formatAttachmentPreviewError(detail)
    return { reason, detail: reason }
  }
  return error instanceof AttachmentOverSizeLimitError
    ? {
        reason: translate(
          'components.native-chat.botFile.overLimit',
          'Over the {{size}} MiB file limit',
          { size: ITEM_FILE_MAX_MIB }
        ),
        detail
      }
    : {
        reason: translate(
          'components.native-chat.botFile.failed',
          "Couldn't download. Retry when connected."
        ),
        detail
      }
}

export function cancelBotFileDownload(path: string, target: RuntimeClientTarget | null): void {
  const key = fileKey(path, target)
  const job = jobs.get(key)
  if (job) {
    job.controller.abort()
    jobs.delete(key)
    publish(key, job.before)
  }
}

/** The saved copy is gone, so the file is offered as a download again. */
export function forgetSavedBotFile(
  path: string,
  target: RuntimeClientTarget | null,
  savedPath: string
): void {
  const key = fileKey(path, target)
  const state = states.get(key)
  if (state?.status === 'done' && state.savedPath === savedPath) {
    publish(key, IDLE)
  }
}

/** Saves the file in Downloads, or where the user picks; resolves to that path, or null when
 *  nothing was saved here. */
export async function startBotFileDownload(
  path: string,
  target: RuntimeClientTarget | null,
  { toDownloads = false, revision = 0 }: { toDownloads?: boolean; revision?: number } = {}
): Promise<string | null> {
  const key = fileKey(path, target)
  if (jobs.has(key)) {
    return null
  }
  const controller = new AbortController()
  const previous = states.get(key)
  const before = previous?.status === 'done' ? previous : IDLE
  jobs.set(key, { controller, before })
  const read = createChatAttachmentReader(target)
  // Throttled, so a fast local read neither re-renders per 384 KiB range nor flickers its figures.
  const readout = createDownloadReadout(() => performance.now())
  const live = (): boolean => jobs.get(key)?.controller === controller
  async function* chunks(): AsyncGenerator<string> {
    for await (const part of attachmentBase64Ranges(
      (request) => read({ ...request, download: true }, controller.signal),
      path,
      ITEM_FILE_MAX_MIB * 1048576,
      { download: true, concurrency: 3 }
    )) {
      controller.signal.throwIfAborted()
      yield part.base64
      const progress = readout(part.offset, part.size)
      if (live() && progress) {
        publish(key, {
          status: 'running',
          bytes: progress.bytes,
          total: progress.total,
          speed: progress.speed
        })
      }
    }
  }
  publish(key, { status: 'running', bytes: 0, total: 0, speed: 0 })
  try {
    const save = await saveNativeChatAttachment(
      chatFileBaseName(path),
      chunks(),
      () => {
        controller.signal.throwIfAborted()
        read.assertCurrent?.()
      },
      [],
      toDownloads
    )
    if (!live()) {
      return null
    }
    jobs.delete(key)
    publish(key, save.canceled ? before : { status: 'done', savedPath: save.savedPath, revision })
    return save.canceled ? null : save.savedPath
  } catch (error) {
    if (live()) {
      jobs.delete(key)
      const failed = failure(error, target?.kind === 'environment')
      if (before.status === 'done') {
        toast.error(failed.reason)
        publish(key, before)
      } else {
        publish(key, { status: 'failed', ...failed })
      }
    }
    return null
  }
}

/** Saves an edited version of this computer's chat file where the user picks; its card then opens
 *  that copy. `images` are saved beside it, and `contentFor` writes the names they got there. */
export async function saveEditedBotFile(
  path: string,
  contentFor: (imageNames: Readonly<Record<string, string>>) => Uint8Array,
  images: string[] = []
): Promise<string | null> {
  const save = await saveNativeChatAttachment(
    chatFileBaseName(path),
    (names) => attachmentSaveChunks(contentFor(names)),
    undefined,
    images
  )
  if (save.canceled || save.savedPath === null) {
    return null
  }
  publish(fileKey(path, null), { status: 'done', savedPath: save.savedPath })
  return save.savedPath
}
