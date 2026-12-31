import { isCommittedAgentSessionAttachmentPath } from '#shared/agent-session/agent-session-attachments'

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
 * A file kept with a chat message, which everyone in the chat reads: it is never written.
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
