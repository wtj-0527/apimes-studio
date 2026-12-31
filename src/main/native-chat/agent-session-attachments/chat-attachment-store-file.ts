import { access, realpath, stat } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { isCommittedAgentSessionAttachmentPath } from '#shared/agent-session/agent-session-attachments'
import { isENOENT } from '../../filesystem/local-file-io/filesystem-path-containment'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import { agentSessionAttachmentStoreRoot } from './agent-session-attachment-references'

const CHAT_DATABASES = ['agent-session-journal.db', 'agent-session-domain.db']

const missingAs =
  <T>(value: T) =>
  (error: unknown): T => {
    if (isENOENT(error)) {
      return value
    }
    throw error
  }

/** The path with links resolved; a file not there yet is named through its folder. */
async function canonicalPath(path: string): Promise<string> {
  const found = await realpath(path).catch(missingAs(null))
  if (found !== null) {
    return found
  }
  const folder = await realpath(dirname(path)).catch(missingAs(dirname(path)))
  return join(folder, basename(path))
}

const folderId = async (path: string): Promise<string | null> =>
  stat(path, { bigint: true }).then(({ dev, ino }) => `${dev}:${ino}`, missingAs(null))

/** Whether this is a chat's stored file, not one in a folder that only has the store's name. */
export async function isChatAttachmentStoreFile(filePath: string): Promise<boolean> {
  const path = resolve(filePath)
  try {
    // By identity, since a volume may take the store's folder in other letters or through a link.
    const ownStore = await folderId(agentSessionAttachmentStoreRoot(getProfileUserDataPath()))
    for (const named of new Set([path, await canonicalPath(path)])) {
      const store = dirname(dirname(named))
      if (ownStore !== null && (await folderId(store)) === ownStore) {
        return true
      }
      // Another profile's chats keep their database beside their store.
      if (isCommittedAgentSessionAttachmentPath(named)) {
        const missing = await Promise.all(
          CHAT_DATABASES.map((name) =>
            access(join(dirname(store), name)).then(() => false, missingAs(true))
          )
        )
        if (!missing.every(Boolean)) {
          return true
        }
      }
    }
    return false
  } catch {
    // Unreadable, so a file that looks like a chat's counts as one.
    return isCommittedAgentSessionAttachmentPath(path)
  }
}
