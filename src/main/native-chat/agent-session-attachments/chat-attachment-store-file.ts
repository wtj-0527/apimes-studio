import { access } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { isCommittedAgentSessionAttachmentPath } from '#shared/agent-session/agent-session-attachments'
import { isENOENT } from '../../filesystem/local-file-io/filesystem-path-containment'

const CHAT_DATABASES = ['agent-session-journal.db', 'agent-session-domain.db']

/** Whether this is a chat's stored file, not one in a folder that only has the store's name. */
export async function isChatAttachmentStoreFile(filePath: string): Promise<boolean> {
  const path = resolve(filePath)
  if (!isCommittedAgentSessionAttachmentPath(path)) {
    return false
  }
  // The chats' own database sits beside their store. Unreadable, the file counts as a chat's.
  const stateDirectory = dirname(dirname(dirname(path)))
  const missing = await Promise.all(
    CHAT_DATABASES.map((name) => access(join(stateDirectory, name)).then(() => false, isENOENT))
  )
  return !missing.every(Boolean)
}
