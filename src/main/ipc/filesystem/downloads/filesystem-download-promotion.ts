import { randomUUID } from 'node:crypto'
import type { BigIntStats } from 'node:fs'
import { link, lstat, open, rename, rm, stat, type FileHandle } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { FileWriteRefusedError } from '#shared/file-write/file-write-disk-precondition'
import { errnoCodeOrUnknown } from '../../../../shared/errors/errno-code'
import { errorMessage } from '../../../../shared/errors/error-message'
import { lstatBigInt } from '../../../filesystem/asar-transparent-fs'
import { changeMacosFileFlags } from '../../../filesystem/macos-file-flags'
import { isENOENT } from '../../../filesystem/local-file-io/filesystem-path-containment'
import { linkWithoutReplacing } from '../../../filesystem/link-without-replacing'

export function decodeDownloadedFileContent(content: string, encoding: 'utf8' | 'base64'): Buffer {
  return encoding === 'base64' ? Buffer.from(content, 'base64') : Buffer.from(content, 'utf8')
}

export function createSiblingTransferPath(destinationPath: string, suffix: string): string {
  // Keep staging beside destination so promotion rename stays on one volume.
  return join(dirname(destinationPath), `.${randomUUID()}.${suffix}`)
}

/** iCloud Drive marks the staged dot-file hidden, and the file keeps that flag under its saved name. */
async function showSavedFileInFinder(filePath: string): Promise<void> {
  if (process.platform === 'darwin') {
    await changeMacosFileFlags(filePath, 'nohidden')
  }
}

export async function cleanupLocalTransferPath(filePath: string | null): Promise<void> {
  if (!filePath) {
    return
  }
  await rm(filePath, { force: true }).catch(() => {})
}

/** Which file this is and what it held, to tell later whether it is still the same one. */
export type DownloadDestinationVersion = { fileIds: string; content: string }

// No ctime: tags, chmod and sync tools change it without touching the content.
export function fileVersionOf(
  entry: BigIntStats,
  file: BigIntStats = entry
): DownloadDestinationVersion {
  return {
    fileIds: [entry.dev, entry.ino, file.dev, file.ino].join(':'),
    content: [entry.size, entry.mtimeNs, file.size, file.mtimeNs].join(':')
  }
}

/** What is at the destination now, for a symlink both the link and its target; null when the name is free. */
export async function inspectDownloadDestination(
  destinationPath: string
): Promise<DownloadDestinationVersion | null> {
  try {
    const entry = await lstatBigInt(destinationPath)
    const file = entry.isSymbolicLink() ? await stat(destinationPath, { bigint: true }) : entry
    if (file.isDirectory()) {
      throw new Error('Cannot download to a directory')
    }
    return fileVersionOf(entry, file)
  } catch (error) {
    if (isENOENT(error)) {
      return null
    }
    throw error
  }
}

/** Another app has the file or name a copy was writing; what is there stays. */
export class OtherAppChangedFileError extends Error {
  constructor(filePath: string, cause?: unknown) {
    const reason = cause === undefined ? '' : `${errorMessage(cause)}. `
    super(`${reason}Another app changed ${filePath} during the copy, so it was left as it is.`, {
      cause
    })
  }
}

type FileId = { dev: number | bigint; ino: number | bigint }

/**
 * False only when the IDs prove two files differ: Windows and some network shares report 0 for an
 * ID they don't know. Enough to accept a copy, never to delete a file.
 */
export function mayBeSameFile(a: FileId, b: FileId): boolean {
  const matches = (x: number | bigint, y: number | bigint): boolean => !x || !y || x === y
  return matches(a.ino, b.ino) && matches(a.dev, b.dev)
}

/**
 * The version of the file just written, or null unless `filePath` still is the open file and holds
 * as many bytes as were written. Ask before closing: exFAT and FAT can change a file's ID on close.
 */
export async function confirmWrittenFile(
  handle: FileHandle,
  filePath: string,
  bytesWritten: number
): Promise<DownloadDestinationVersion | null> {
  const written = await handle.stat({ bigint: true })
  const atPath = await lstatBigInt(filePath).catch(() => null)
  const size = BigInt(bytesWritten)
  return written.size === size &&
    atPath?.isFile() &&
    atPath.size === size &&
    mayBeSameFile(written, atPath)
    ? fileVersionOf(written)
    : null
}

/** Compares ID and size only: a volume can settle a file's time after it is closed. */
async function assertStagedFileKept(
  tempPath: string,
  stagedVersion: DownloadDestinationVersion | undefined
): Promise<BigIntStats> {
  const staged = await lstat(tempPath, { bigint: true })
  if (stagedVersion) {
    const [dev = 0n, ino = 0n] = stagedVersion.fileIds.split(':').map(BigInt)
    const isKept =
      staged.isFile() &&
      stagedVersion.content.startsWith(`${staged.size}:`) &&
      mayBeSameFile(staged, { dev, ino })
    if (!isKept) {
      throw new OtherAppChangedFileError(tempPath)
    }
  }
  return staged
}

export async function assertDestinationStillUnclaimed(destinationPath: string): Promise<void> {
  try {
    await stat(destinationPath)
  } catch (error) {
    if (isENOENT(error)) {
      return
    }
    throw error
  }
  throw new Error('Destination file appeared before download completed')
}

/** Refuses when another save took the name; a volume without hard links can only check first. */
async function moveWithoutReplacing(from: string, to: string): Promise<void> {
  let linked: boolean
  try {
    linked = await linkWithoutReplacing(from, to)
  } catch {
    await assertDestinationStillUnclaimed(to)
    await rename(from, to)
    return
  }
  if (!linked) {
    throw new FileWriteRefusedError()
  }
  await cleanupLocalTransferPath(from)
}

/** Removes the file only while it is the one `version` describes; anything else there stays. */
export async function removeFileIfUnchanged(
  filePath: string,
  version: DownloadDestinationVersion
): Promise<void> {
  const isSame = async (path: string): Promise<boolean> => {
    const current = await inspectDownloadDestination(path).catch(() => null)
    return current?.fileIds === version.fileIds && current.content === version.content
  }
  if (!(await isSame(filePath))) {
    return
  }
  // Another app can replace the file after the check, so it is checked again under a name only we use.
  const movedPath = createSiblingTransferPath(filePath, 'removing')
  try {
    await rename(filePath, movedPath)
  } catch {
    return
  }
  if (await isSame(movedPath)) {
    await cleanupLocalTransferPath(movedPath)
    return
  }
  await moveWithoutReplacing(movedPath, filePath).catch((error: unknown) =>
    console.warn(`[downloads] Kept a changed file at ${movedPath}:`, error)
  )
}

export async function promoteDownloadedFile(
  tempPath: string,
  destinationPath: string,
  destinationVersion: DownloadDestinationVersion | null
): Promise<void> {
  if (destinationVersion === null) {
    try {
      // Unlike rename, link fails when another save took the name first.
      await link(tempPath, destinationPath)
      await cleanupLocalTransferPath(tempPath)
    } catch {
      // The name is taken, or the volume has no hard links.
      await assertDestinationStillUnclaimed(destinationPath)
      await rename(tempPath, destinationPath)
    }
    await showSavedFileInFinder(destinationPath)
    return
  }

  const current = await inspectDownloadDestination(destinationPath)
  if (
    current?.fileIds !== destinationVersion.fileIds ||
    current.content !== destinationVersion.content
  ) {
    throw new FileWriteRefusedError()
  }
  const backupPath = createSiblingTransferPath(destinationPath, 'backup')
  await rename(destinationPath, backupPath)
  try {
    // An editor can save between the check and the move. FAT volumes can change a file's ID on rename.
    const moved = await inspectDownloadDestination(backupPath)
    if (moved?.content !== destinationVersion.content) {
      throw new FileWriteRefusedError()
    }
    await moveWithoutReplacing(tempPath, destinationPath)
  } catch (error) {
    try {
      await moveWithoutReplacing(backupPath, destinationPath)
    } catch (restoreError) {
      console.warn(`[downloads] Kept the previous file at ${backupPath}:`, restoreError)
    }
    throw error
  }
  await showSavedFileInFinder(destinationPath)
  // A writer with an open handle can still update the old file while we claim the name.
  const latest = await inspectDownloadDestination(backupPath).catch(() => null)
  if (latest?.content !== destinationVersion.content) {
    console.warn(`[downloads] Skipped cleanup of a changed or unreadable backup at ${backupPath}`)
    return
  }
  await cleanupLocalTransferPath(backupPath)
}

const COPY_FALLBACK_CHUNK_BYTES = 1024 * 1024
// Volumes without hard links (FAT, exFAT, some network shares).
const NO_HARD_LINK_CODES = new Set(['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EXDEV', 'EMLINK'])

/** Without hard links, placing a finished file takes a second full copy. */
export async function canHardLinkBeside(destinationPath: string): Promise<boolean> {
  const probePath = createSiblingTransferPath(destinationPath, 'probe')
  const linkPath = createSiblingTransferPath(destinationPath, 'probe')
  const probe = await open(probePath, 'wx').catch(() => null)
  if (!probe) {
    return false
  }
  try {
    // Not empty: exFAT and FAT change an empty file's ID when it is renamed.
    await probe.writeFile('1')
    const version = fileVersionOf(await probe.stat({ bigint: true }))
    const linked = await link(probePath, linkPath).then(
      () => true,
      () => false
    )
    // Before closing, which can change the file's time or ID.
    await removeFileIfUnchanged(linkPath, version)
    await removeFileIfUnchanged(probePath, version)
    return linked
  } catch {
    return false
  } finally {
    await probe.close().catch(() => {})
  }
}

/**
 * Moves the finished file to the first name nothing holds, never replacing a file: a link (or, on
 * a volume without links, an exclusive create that the file is then copied into) fails when the
 * name was taken while it downloaded, and the next free name is tried. `signal` is checked only
 * before a name is claimed; once a copy into a new file starts, it runs to the end. Returns where
 * the file went and which file it is there. With `stagedVersion`, a temporary file
 * another app replaced or resized is neither placed nor removed.
 */
export async function promoteDownloadedFileWithoutOverwrite(
  tempPath: string,
  destinationPath: string,
  nextFreePath: () => Promise<string>,
  signal?: AbortSignal,
  stagedVersion?: DownloadDestinationVersion
): Promise<{ path: string; version: DownloadDestinationVersion }> {
  let target = destinationPath
  let hardLinks = true
  for (let attempt = 0; attempt < 8; attempt += 1) {
    signal?.throwIfAborted()
    try {
      const staged = await assertStagedFileKept(tempPath, stagedVersion)
      let version = fileVersionOf(staged)
      if (hardLinks) {
        await link(tempPath, target)
      } else {
        version = await copyIntoNewFile(tempPath, target, Number(staged.mode) & 0o777)
      }
      await assertStagedFileKept(tempPath, stagedVersion)
      await (stagedVersion
        ? removeFileIfUnchanged(tempPath, fileVersionOf(staged))
        : cleanupLocalTransferPath(tempPath))
      await showSavedFileInFinder(target)
      return { path: target, version }
    } catch (error) {
      const code = errnoCodeOrUnknown(error)
      if (code === 'EEXIST') {
        target = await nextFreePath()
      } else if (hardLinks && NO_HARD_LINK_CODES.has(code)) {
        hardLinks = false
      } else {
        throw error
      }
    }
  }
  throw new Error(`Could not choose a unique file name in ${dirname(destinationPath)}.`)
}

/**
 * Writes through the handle that created the file, so nothing another app saves there is touched.
 * Once created, the file is never removed or renamed here, even when the copy fails: Node can't
 * remove a file by its handle, and removing it by name could take a file another app saved under
 * that name in between. A failed copy says where it stopped and that an incomplete file may be
 * left there; it can't say more, since another app may have replaced or removed that name since.
 *
 * Errors: the first failure reading the staged copy or writing the new file is the one reported;
 * the new file is always closed, and its close failing (a lost write) is reported when nothing
 * failed before. Closing the read-only staged copy is best effort: nothing it wrote can be lost.
 */
async function copyIntoNewFile(
  sourcePath: string,
  targetPath: string,
  mode: number
): Promise<DownloadDestinationVersion> {
  const target = await open(targetPath, 'wx', mode)
  let created: DownloadDestinationVersion | null = null
  let bytesWritten = 0
  let failed = false
  let failure: unknown = null
  let source: FileHandle | null = null
  try {
    source = await open(sourcePath, 'r')
    const buffer = Buffer.alloc(COPY_FALLBACK_CHUNK_BYTES)
    for (;;) {
      const { bytesRead } = await source.read(buffer, 0, buffer.length, null)
      if (bytesRead === 0) {
        break
      }
      for (let written = 0; written < bytesRead;) {
        written += (await target.write(buffer, written, bytesRead - written)).bytesWritten
      }
      bytesWritten += bytesRead
    }
    created = await confirmWrittenFile(target, targetPath, bytesWritten)
    if (!created) {
      throw new OtherAppChangedFileError(targetPath)
    }
  } catch (error) {
    failed = true
    failure = error
  }
  await source?.close().catch(() => {})
  // Network shares and full disks can report a lost write only when the file closes.
  await target.close().catch((error: unknown) => {
    if (!failed) {
      failed = true
      failure = error
    }
  })
  if (failure instanceof OtherAppChangedFileError) {
    throw failure
  }
  if (failed || !created) {
    const reason = errorMessage(failure)
    throw new Error(
      `Saving to ${targetPath} stopped partway (${reason}). An incomplete file may be left there.`,
      { cause: failure }
    )
  }
  return created
}

export type DownloadFileResult = { canceled: true } | { canceled: false; destinationPath: string }

export const DOWNLOAD_SESSION_TTL_MS = 30 * 60 * 1000
