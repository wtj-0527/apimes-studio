import { isCommittedAgentSessionAttachmentPath } from '#shared/agent-session/agent-session-attachments'
import type { RuntimeClientTarget } from '#shared/remote-runtime/host-catalog/runtime-client-target'
import {
  chatFileEnvironmentId,
  chatFileRefusalOf,
  type ChatFileRefusal
} from '@/runtime/files/chat-files/chat-file-client'

type StoredFile = { filePath: string; runtimeEnvironmentId?: string | null }

/** Main's last answers, for showing a tab only: a chat's database can come back, so writes ask again. */
const answers = new Map<string, boolean>()
const asked = new Set<string>()
const listeners = new Set<() => void>()

export function subscribeChatStoreFiles(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function remember(filePath: string, stored: boolean | undefined): void {
  if (answers.get(filePath) === stored) {
    return
  }
  if (stored === undefined) {
    answers.delete(filePath)
  } else {
    answers.set(filePath, stored)
  }
  listeners.forEach((listener) => listener())
}

function askMain(filePath: string): Promise<boolean> {
  asked.add(filePath)
  return window.api.fs.isChatAttachmentStoreFile({ filePath }).then(
    (stored) => {
      remember(filePath, stored)
      return stored
    },
    () => {
      asked.delete(filePath)
      remember(filePath, undefined)
      return true
    }
  )
}

/**
 * A file kept with a chat message, which everyone in the chat reads: only its host writes it.
 * One in a folder that only has the store's name counts too, until this computer says it is not;
 * one reached through another name counts once this computer says it is.
 */
export function isChatStoreFile(file: StoredFile): boolean {
  const { filePath } = file
  const named = isCommittedAgentSessionAttachmentPath(filePath)
  if (file.runtimeEnvironmentId?.trim()) {
    return named
  }
  if (named && !asked.has(filePath)) {
    void askMain(filePath)
  }
  return answers.get(filePath) ?? named
}

/** The same question answered by what is on the disk now, whatever a file on this computer is named. */
export async function isChatStoreFileNow(
  file: StoredFile,
  onThisComputer: boolean
): Promise<boolean> {
  const named = isCommittedAgentSessionAttachmentPath(file.filePath)
  return onThisComputer || (named && !file.runtimeEnvironmentId?.trim())
    ? askMain(file.filePath)
    : named
}

export function chatFileTarget(file: StoredFile): RuntimeClientTarget {
  const environmentId = file.runtimeEnvironmentId?.trim()
  return environmentId ? { kind: 'environment', environmentId } : { kind: 'local' }
}

/** Per chat file: why its edits can't go into the chat, or null where they do. */
const refusals = new Map<string, ChatFileRefusal | null>()
/** Files whose computer couldn't say, which is no answer either way. */
const unchecked = new Set<string>()
const askedFiles = new Set<string>()
const ASK_AGAIN_MS = 15_000

const fileKey = (file: StoredFile): string =>
  JSON.stringify([chatFileEnvironmentId(chatFileTarget(file)), file.filePath])

/** Whether edits of this tab go into the chat itself; null until its computer answers. */
export function savesIntoChat(file: StoredFile): boolean | null {
  if (!isCommittedAgentSessionAttachmentPath(file.filePath) || !isChatStoreFile(file)) {
    return false
  }
  const key = fileKey(file)
  const known = refusals.get(key)
  if (known === undefined && !askedFiles.has(key)) {
    askedFiles.add(key)
    savesIntoChatNow(file).catch(() => {
      // It is away; whoever still shows or saves the file asks again.
      setTimeout(() => {
        askedFiles.delete(key)
        listeners.forEach((listener) => listener())
      }, ASK_AGAIN_MS)
    })
  }
  return known === undefined ? null : known === null
}

/** Why they don't: `unchecked` when that couldn't be asked, null while it is asked or where they do. */
export const chatFileRefusal = (file: StoredFile): ChatFileRefusal | 'unchecked' | null => {
  const key = fileKey(file)
  return refusals.get(key) ?? (unchecked.has(key) ? 'unchecked' : null)
}

/** The same answered by its computer now; rejects when that can't be reached. */
export async function savesIntoChatNow(file: StoredFile): Promise<boolean> {
  if (!isCommittedAgentSessionAttachmentPath(file.filePath)) {
    return false
  }
  const key = fileKey(file)
  let refusal: ChatFileRefusal | null
  try {
    refusal = await chatFileRefusalOf(chatFileTarget(file), file.filePath)
  } catch (error) {
    if (!refusals.has(key) && !unchecked.has(key)) {
      unchecked.add(key)
      listeners.forEach((listener) => listener())
    }
    throw error
  }
  if (unchecked.delete(key) || refusals.get(key) !== refusal) {
    refusals.set(key, refusal)
    listeners.forEach((listener) => listener())
  }
  return refusal === null
}
