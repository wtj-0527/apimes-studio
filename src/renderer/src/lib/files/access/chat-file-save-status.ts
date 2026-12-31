// Where each open chat file's edits stand, for its header, its notice bar and autosave.
import { errorMessage } from '#shared/errors/error-message'
import { useSyncExternalStore } from 'react'
import type { ChatFileWriter } from '#shared/chat-files/chat-file-edit'
import { createListenerSet } from '#shared/collections/listener-set'

export type ChatFileSaveFailure = 'disk' | 'access' | 'other'

export type ChatFileSaveStatus =
  | { state: 'saving' }
  | { state: 'saved'; merged?: ChatFileWriter }
  | { state: 'offline'; retryAt: number }
  | { state: 'failed'; reason: ChatFileSaveFailure; retryAt: number }
  | { state: 'conflict'; revision: number; by: ChatFileWriter }
  /** `unrestorable`: its disk can't put it back safely, so only a copy keeps the edits. */
  | { state: 'deleted'; unrestorable?: true }

type StatusFile = { filePath: string; runtimeEnvironmentId?: string | null }

const statuses = new Map<string, ChatFileSaveStatus>()
const listeners = createListenerSet()
const OFFLINE_RETRY_MS = 5_000
const FAILED_RETRY_MS = 30_000

export const chatFileKeyOf = ({ filePath, runtimeEnvironmentId }: StatusFile): string =>
  JSON.stringify([filePath, runtimeEnvironmentId?.trim() || null])

export const subscribeChatFileSaves = listeners.subscribe

export function chatFileSaveStatus(file: StatusFile): ChatFileSaveStatus | null {
  return statuses.get(chatFileKeyOf(file)) ?? null
}

export function useChatFileSaveStatus(file: StatusFile): ChatFileSaveStatus | null {
  return useSyncExternalStore(subscribeChatFileSaves, () => chatFileSaveStatus(file))
}

export function setChatFileSaveStatus(file: StatusFile, status: ChatFileSaveStatus | null): void {
  const key = chatFileKeyOf(file)
  if (status) {
    statuses.set(key, status)
  } else if (!statuses.delete(key)) {
    return
  }
  listeners.notify()
}

/** Notes why a save threw; answers when autosave may try again. */
export function noteChatFileSaveError(file: StatusFile, error: unknown): void {
  const message = errorMessage(error)
  const offline =
    /offline|disconnect|not connected|timed? ?out|connection (closed|lost|changed)|unavailable|unreachable|ECONN|closed before/i.test(
      message
    )
  if (offline) {
    setChatFileSaveStatus(file, { state: 'offline', retryAt: Date.now() + OFFLINE_RETRY_MS })
    return
  }
  const reason = /ENOSPC|EDQUOT|disk (space|full)|no space/i.test(message)
    ? 'disk'
    : /EACCES|EPERM|EROFS|permission|access denied/i.test(message)
      ? 'access'
      : 'other'
  setChatFileSaveStatus(file, { state: 'failed', reason, retryAt: Date.now() + FAILED_RETRY_MS })
}

/** Whether autosave must wait: for the person to pick a side, or before trying a failed save again. */
export function holdsChatFileAutosave(file: StatusFile): boolean {
  const status = chatFileSaveStatus(file)
  return (
    status?.state === 'conflict' ||
    status?.state === 'deleted' ||
    ((status?.state === 'offline' || status?.state === 'failed') && status.retryAt > Date.now())
  )
}
