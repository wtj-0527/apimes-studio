import { isCommittedAgentSessionAttachmentPath } from '#shared/agent-session/agent-session-attachments'

type StoredFile = { filePath: string; runtimeEnvironmentId?: string | null }

/** Main's last answers, for showing a tab only: a chat's database can come back, so writes ask again. */
const ordinary = new Set<string>()
const asked = new Set<string>()

function askMain(filePath: string): Promise<boolean> {
  asked.add(filePath)
  return window.api.fs.isChatAttachmentStoreFile({ filePath }).then(
    (stored) => {
      if (stored) {
        ordinary.delete(filePath)
      } else {
        ordinary.add(filePath)
      }
      return stored
    },
    () => {
      asked.delete(filePath)
      ordinary.delete(filePath)
      return true
    }
  )
}

/**
 * A file kept with a chat message, which everyone in the chat reads: it is never written.
 * One in a folder that only has the store's name counts too, until this computer says it is not.
 */
export function isChatStoreFile(file: StoredFile): boolean {
  const { filePath } = file
  if (!isCommittedAgentSessionAttachmentPath(filePath)) {
    return false
  }
  if (file.runtimeEnvironmentId?.trim()) {
    return true
  }
  if (!asked.has(filePath)) {
    void askMain(filePath)
  }
  return !ordinary.has(filePath)
}

/** The same question right before a write, answered by what is on the disk now. */
export async function isChatStoreFileNow(file: StoredFile): Promise<boolean> {
  return isCommittedAgentSessionAttachmentPath(file.filePath) && !file.runtimeEnvironmentId?.trim()
    ? askMain(file.filePath)
    : isChatStoreFile(file)
}
