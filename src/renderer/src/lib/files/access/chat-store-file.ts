import { isCommittedAgentSessionAttachmentPath } from '#shared/agent-session/agent-session-attachments'

const ordinary = new Set<string>()
const asked = new Set<string>()

/**
 * A file kept with a chat message, which everyone in the chat reads: it is never written.
 * One in a folder that only has the store's name counts too, until this computer says it is not.
 */
export function isChatStoreFile(file: {
  filePath: string
  runtimeEnvironmentId?: string | null
}): boolean {
  const { filePath } = file
  if (!isCommittedAgentSessionAttachmentPath(filePath)) {
    return false
  }
  if (file.runtimeEnvironmentId?.trim()) {
    return true
  }
  if (!asked.has(filePath)) {
    asked.add(filePath)
    window.api.fs
      .isChatAttachmentStoreFile({ filePath })
      .then((stored) => stored || ordinary.add(filePath))
      .catch(() => asked.delete(filePath))
  }
  return !ordinary.has(filePath)
}
