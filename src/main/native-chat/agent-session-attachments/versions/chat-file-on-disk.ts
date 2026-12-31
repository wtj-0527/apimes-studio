// The chat's own file: which one a path means, and what it holds now.
import { lstat, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { AGENT_SESSION_ATTACHMENT_MAX_BYTES } from '#shared/agent-session/agent-session-attachments'
import { isDefinitiveAbsence } from '#shared/errors/definitive-filesystem-absence'
import { openAttachmentFile } from '../agent-session-attachment-real-file'
import { attachmentContentUploadId } from '../agent-session-attachment-content-id'
import {
  isAgentSessionAttachmentPartFile,
  parseAgentSessionAttachmentStorePath
} from '../agent-session-attachment-references'
import {
  type ChatFileManifest,
  type DiskMark,
  diskMarkOf,
  readChatFileManifest
} from './chat-file-manifest'

export const NOT_EDITABLE = 'This chat file can’t be edited'

/** Too large, or stored under its own content: such a file never gets an original. */
export class KeepsNoOriginalError extends Error {}

export type ChatFileTarget = { path: string; uploadId: string; name: string; folder: string }
export type LatestChatFile = { bytes: Buffer; mark: DiskMark }

export function chatFileTargetOf(storeRoot: string, rootDir: string, path: string): ChatFileTarget {
  const stored = path.split(/[\\/]/).includes('..')
    ? null
    : parseAgentSessionAttachmentStorePath(storeRoot, path)
  if (!stored) {
    throw new Error(NOT_EDITABLE)
  }
  return { path, ...stored, folder: join(rootDir, stored.uploadId) }
}

/** What the file holds now, or null once it is gone; throws for one that isn't the chat's own. */
export async function readLatestChatFile(
  storeRoot: string,
  target: ChatFileTarget
): Promise<LatestChatFile | null> {
  let stats: Awaited<ReturnType<typeof lstat>>
  try {
    stats = await lstat(target.path)
  } catch (error) {
    if (isDefinitiveAbsence(error)) {
      return null
    }
    throw error
  }
  if (!stats.isFile()) {
    throw new Error(NOT_EDITABLE)
  }
  const file = await openAttachmentFile(storeRoot, target.path)
  let bytes: Buffer
  try {
    if (file.stats.size > AGENT_SESSION_ATTACHMENT_MAX_BYTES) {
      throw new KeepsNoOriginalError('file_too_large')
    }
    stats = file.stats
    bytes = await file.handle.readFile()
  } finally {
    await file.handle.close()
  }
  const at = stats.mtimeMs
  // Several messages can hold one picture or page stored under its own content.
  const day = 24 * 60 * 60 * 1000
  if (
    attachmentContentUploadId(bytes, true) === target.uploadId ||
    [at - day, at, at + day].some(
      (time) => attachmentContentUploadId(bytes, false, time) === target.uploadId
    )
  ) {
    throw new KeepsNoOriginalError(NOT_EDITABLE)
  }
  // Taken before the read, so a write during it is read again.
  return { bytes, mark: diskMarkOf(stats) }
}

/** The list of a file nobody has written since it was last read; null when it must be read. */
export async function unwrittenChatFile(target: ChatFileTarget): Promise<ChatFileManifest | null> {
  const manifest = await readChatFileManifest(target.folder, target.name)
  if (!manifest?.disk || manifest.pending) {
    return null
  }
  const now = await lstat(target.path).catch(() => null)
  return now && isDeepStrictEqual(diskMarkOf(now), manifest.disk) ? manifest : null
}

export async function dropLeftoverParts(folder: string): Promise<void> {
  const names = await readdir(folder)
  await Promise.all(
    names
      .filter(isAgentSessionAttachmentPartFile)
      .map((name) => rm(join(folder, name), { force: true }).catch(() => {}))
  )
}
