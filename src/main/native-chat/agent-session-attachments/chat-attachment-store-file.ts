import { realpath as walkedRealpath } from 'node:fs'
import { access, realpath, stat } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { isCommittedAgentSessionAttachmentPath } from '#shared/agent-session/agent-session-attachments'
import { isENOENT } from '../../filesystem/local-file-io/filesystem-path-containment'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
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

// Some Windows volumes, such as RAM disks, refuse the native call.
const linksResolved = (path: string): Promise<string> =>
  realpath(path).catch((error: unknown) => {
    if (isENOENT(error)) {
      throw error
    }
    return promisify(walkedRealpath)(path)
  })

/** The path with links resolved; a file not there yet is named through its folder. */
async function canonicalPath(path: string): Promise<string> {
  const found = await linksResolved(path).catch(missingAs(null))
  if (found !== null) {
    return found
  }
  const folder = await linksResolved(dirname(path)).catch(missingAs(dirname(path)))
  return join(folder, basename(path))
}

/** Null when the folder is missing or its volume numbers no files. */
const folderId = async (path: string): Promise<string | null> =>
  stat(path, { bigint: true }).then(
    ({ dev, ino }) => (ino === 0n ? null : `${dev}:${ino}`),
    missingAs(null)
  )

const hasChatDatabase = async (folder: string): Promise<boolean> => {
  const found = await Promise.all(
    CHAT_DATABASES.map((name) => access(join(folder, name)).then(() => true, missingAs(false)))
  )
  return found.includes(true)
}

/** Whether this is a chat's stored file, by the folder it is really in. What can't be told counts as one. */
export async function isChatAttachmentStoreFile(filePath: string): Promise<boolean> {
  const path = windowsFsPath(resolve(filePath))
  try {
    // By identity, since a path may reach the store in other letters or through a link.
    const ownStore = await folderId(agentSessionAttachmentStoreRoot(getProfileUserDataPath()))
    for (const named of new Set([path, await canonicalPath(path)])) {
      const store = dirname(dirname(named))
      const storeId = await folderId(store)
      if (storeId !== null && storeId === ownStore) {
        return true
      }
      if (
        isCommittedAgentSessionAttachmentPath(named) &&
        // Another profile's chats keep their database beside their store; a missing store can't be told.
        (storeId === null || (await hasChatDatabase(dirname(store))))
      ) {
        return true
      }
    }
    return false
  } catch {
    return true
  }
}
