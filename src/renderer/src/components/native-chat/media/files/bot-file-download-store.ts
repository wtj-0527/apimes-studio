import { useSyncExternalStore } from 'react'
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
import { saveNativeChatAttachment } from './native-chat-attachment-save'

export type BotFileDownloadState =
  | { status: 'idle' }
  | { status: 'running'; bytes: number; total: number; speed: number }
  | { status: 'done'; savedPath: string | null }
  | { status: 'failed'; reason: string; detail: string }

const IDLE: BotFileDownloadState = { status: 'idle' }

// Module state, so a download keeps going and keeps its card's state while the transcript unmounts the row.
const states = new Map<string, BotFileDownloadState>()
const jobs = new Map<string, AbortController>()
const listeners = new Set<() => void>()
const sizes = new Map<string, Promise<number | null>>()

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
  const key = JSON.stringify([path, target])
  return useSyncExternalStore(subscribe, () => states.get(key) ?? IDLE)
}

/** The file's size from a one-byte read, once per file and host; null when the host can't say. */
export function botFileSize(
  path: string,
  target: RuntimeClientTarget | null
): Promise<number | null> {
  const key = JSON.stringify([path, target])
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
  const key = JSON.stringify([path, target])
  const job = jobs.get(key)
  if (job) {
    job.abort()
    jobs.delete(key)
    // Back to how the card was before the download, with nothing to say about it.
    publish(key, IDLE)
  }
}

/** The card saves to Downloads. A preview can ask for a destination instead. */
export function startBotFileDownload(
  path: string,
  target: RuntimeClientTarget | null,
  direct = true
): void {
  const key = JSON.stringify([path, target])
  if (jobs.has(key)) {
    return
  }
  const controller = new AbortController()
  jobs.set(key, controller)
  const read = createChatAttachmentReader(target)
  // Throttled, so a fast local read neither re-renders per 384 KiB range nor flickers its figures.
  const readout = createDownloadReadout(() => performance.now())
  const live = (): boolean => jobs.get(key) === controller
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
  void saveNativeChatAttachment(
    chatFileBaseName(path),
    chunks(),
    () => {
      controller.signal.throwIfAborted()
      read.assertCurrent?.()
    },
    direct
  ).then(
    (savedPath) => {
      if (live()) {
        jobs.delete(key)
        publish(key, !direct && !savedPath ? IDLE : { status: 'done', savedPath })
      }
    },
    (error: unknown) => {
      if (live()) {
        jobs.delete(key)
        publish(key, { status: 'failed', ...failure(error, target?.kind === 'environment') })
      }
    }
  )
}
