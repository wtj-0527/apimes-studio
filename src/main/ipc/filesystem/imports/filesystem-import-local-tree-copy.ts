import { constants, type Stats } from 'node:fs'
import { mkdir, type FileHandle } from 'node:fs/promises'
import { basename, join } from 'node:path'
import {
  lstat,
  lstatBigInt,
  open,
  readdirWithFileTypes,
  rmdir
} from '../../../filesystem/asar-transparent-fs'
import { assertWindowsUsableEntryName } from '../../../filesystem/windows-entry-name'
import { settleAllOrThrowFirst } from '../../../../shared/concurrency/map-with-concurrency'
import { assertNotCopyIntoSelf } from '../../../../shared/copy-path'
import {
  confirmWrittenFile,
  OtherAppChangedFileError,
  removeFileIfUnchanged,
  type DownloadDestinationVersion
} from '../downloads/filesystem-download-promotion'

const COPY_BATCH_SIZE = 4
const MIN_CHUNK_BYTES = 4 * 1024
const MAX_CHUNK_BYTES = 1024 * 1024

type CreatedEntries = {
  files: { path: string; version: DownloadDestinationVersion }[]
  folders: { path: string; ids: string }[]
}

async function folderIds(path: string): Promise<string> {
  const { dev, ino } = await lstatBigInt(path)
  return `${dev}:${ino}`
}

export async function preScanForSymlinks(dirPath: string): Promise<boolean> {
  const entries = await readdirWithFileTypes(dirPath)
  for (const entry of entries) {
    if (entry.isSymbolicLink()) {
      return true
    }
    if (entry.isDirectory()) {
      const childPath = join(dirPath, entry.name)
      if (await preScanForSymlinks(childPath)) {
        return true
      }
    }
  }
  return false
}

export async function recursiveCopyDir(srcDir: string, destDir: string): Promise<void> {
  assertWindowsUsableEntryName(destDir)
  // The walk reads the destination as it grows, so a copy into the source never ends.
  await assertNotCopyIntoSelf(srcDir, await lstatBigInt(srcDir), destDir)
  // A failed exclusive mkdir gives us no ownership to roll back.
  await mkdir(destDir, { recursive: false })
  const created: CreatedEntries = { files: [], folders: [] }
  try {
    created.folders.push({ path: destDir, ids: await folderIds(destDir) })
    await copyDirectoryContents(srcDir, destDir, created)
  } catch (error) {
    await removeCreatedEntries(created)
    throw error
  }
}

/** Another app can save into the new folder during the copy, so only what surely is this import's goes. */
async function removeCreatedEntries({ files, folders }: CreatedEntries): Promise<void> {
  for (const { path, version } of files) {
    await removeFileIfUnchanged(path, version)
  }
  for (const folder of folders.toReversed()) {
    if ((await folderIds(folder.path).catch(() => null)) === folder.ids) {
      await rmdir(folder.path).catch(() => {})
    }
  }
}

async function copyDirectoryContents(
  srcDir: string,
  destDir: string,
  created: CreatedEntries
): Promise<void> {
  const entries = await readdirWithFileTypes(srcDir)
  // Finish every batch before descending or rolling back so nested folders share one limit.
  const files: string[] = []
  async function copyFile(name: string, statResult?: Stats): Promise<void> {
    const path = join(destDir, name)
    const version = await copyLocalFileNoFollow(join(srcDir, name), path, statResult)
    created.files.push({ path, version })
  }
  async function flushFiles(): Promise<void> {
    await settleAllOrThrowFirst(files.map((name) => copyFile(name)))
    files.length = 0
  }
  for (const entry of entries) {
    if (entry.isFile()) {
      files.push(entry.name)
      if (files.length === COPY_BATCH_SIZE) {
        await flushFiles()
      }
      continue
    }
    if (files.length > 0) {
      await flushFiles()
    }
    const srcPath = join(srcDir, entry.name)
    const dstPath = join(destDir, entry.name)
    const statResult = await lstat(srcPath)
    if (statResult.isSymbolicLink()) {
      throw new Error(`Symlink not allowed in '${entry.name}'`)
    }
    if (statResult.isDirectory()) {
      assertWindowsUsableEntryName(dstPath)
      await mkdir(dstPath, { recursive: false })
      created.folders.push({ path: dstPath, ids: await folderIds(dstPath) })
      await copyDirectoryContents(srcPath, dstPath, created)
      continue
    }
    if (!statResult.isFile()) {
      throw new Error(`Unsupported file type in '${entry.name}'`)
    }
    await copyFile(entry.name, statResult)
  }
  if (files.length > 0) {
    await flushFiles()
  }
}

/**
 * Returns which file it wrote, and fails when another app took its name meanwhile. A failed copy
 * removes its file, unless that is not surely the one it wrote.
 */
export async function copyLocalFileNoFollow(
  srcPath: string,
  dstPath: string,
  statResult?: Stats
): Promise<DownloadDestinationVersion> {
  assertWindowsUsableEntryName(dstPath)
  const beforeOpenStat = statResult ?? (await lstat(srcPath))
  if (beforeOpenStat.isSymbolicLink()) {
    throw new Error(`Symlink not allowed in '${basename(srcPath)}'`)
  }
  if (!beforeOpenStat.isFile()) {
    throw new Error(`Unsupported file type in '${basename(srcPath)}'`)
  }

  const sourceHandle = await open(srcPath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try {
    const openedStat = await sourceHandle.stat()
    if (
      !openedStat.isFile() ||
      (typeof beforeOpenStat.size === 'number' && openedStat.size !== beforeOpenStat.size) ||
      (typeof beforeOpenStat.ino === 'number' &&
        beforeOpenStat.ino !== 0 &&
        openedStat.ino !== 0 &&
        openedStat.ino !== beforeOpenStat.ino) ||
      (typeof beforeOpenStat.dev === 'number' &&
        beforeOpenStat.dev !== 0 &&
        openedStat.dev !== 0 &&
        openedStat.dev !== beforeOpenStat.dev)
    ) {
      throw new Error(`File changed during import: '${basename(srcPath)}'`)
    }
    // Copy from the authorized O_NOFOLLOW handle so a swapped source cannot redirect through a symlink.
    // Keep the source's execute bits, but stay owner-writable like files the user creates in Orca.
    const destinationHandle = await open(dstPath, 'wx', (openedStat.mode | 0o200) & 0o777)
    return await copyIntoOpenFile(sourceHandle, openedStat.size, destinationHandle, dstPath)
  } finally {
    await sourceHandle.close().catch(() => {})
  }
}

async function copyIntoOpenFile(
  source: FileHandle,
  sourceSize: number,
  destination: FileHandle,
  dstPath: string
): Promise<DownloadDestinationVersion> {
  let bytesWritten = 0
  const confirm = () => confirmWrittenFile(destination, dstPath, bytesWritten)
  // The file after this copy's own last write: any later change is another app's.
  let written: DownloadDestinationVersion | null = null
  try {
    const chunks: AsyncIterable<Buffer> = source.createReadStream({
      highWaterMark: Math.min(Math.max(sourceSize, MIN_CHUNK_BYTES), MAX_CHUNK_BYTES)
    })
    for await (const chunk of chunks) {
      try {
        for (let offset = 0; offset < chunk.length;) {
          const wrote = await destination.write(chunk, offset, chunk.length - offset)
          offset += wrote.bytesWritten
          bytesWritten += wrote.bytesWritten
        }
      } finally {
        written = await confirm()
      }
      if (!written) {
        throw new OtherAppChangedFileError(dstPath)
      }
    }
    const finished = await confirm()
    if (!finished) {
      throw new OtherAppChangedFileError(dstPath)
    }
    // Not `finished` when anything was written: another app can have changed the file since.
    written ??= finished
    // Network shares and full disks can report a lost write only here.
    await destination.close()
    return written
  } catch (error) {
    const current = await confirm().catch(() => undefined)
    const isOurs = current !== null
    // Before the first write `current` is an empty file, so nothing can be lost.
    const removable = written ?? (bytesWritten === 0 ? current : null)
    if (isOurs && removable) {
      await removeFileIfUnchanged(dstPath, removable)
    }
    await destination.close().catch(() => {})
    throw isOurs || error instanceof OtherAppChangedFileError
      ? error
      : new OtherAppChangedFileError(dstPath, error)
  }
}
