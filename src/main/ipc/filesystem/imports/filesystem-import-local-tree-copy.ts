import { constants, type BigIntStats, type Stats } from 'node:fs'
import { mkdir } from 'node:fs/promises'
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
  fileVersionOf,
  removeFileIfUnchanged,
  type DownloadDestinationVersion
} from '../downloads/filesystem-download-promotion'

const COPY_BATCH_SIZE = 4

type CreatedEntries = {
  files: { path: string; version: DownloadDestinationVersion }[]
  folders: string[]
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
  const created: CreatedEntries = { files: [], folders: [destDir] }
  try {
    await copyDirectoryContents(srcDir, destDir, created)
  } catch (error) {
    await removeCreatedEntries(created)
    throw error
  }
}

/** Another app can save into the new folder during the copy, so only what this import wrote goes. */
async function removeCreatedEntries({ files, folders }: CreatedEntries): Promise<void> {
  for (const { path, version } of files) {
    await removeFileIfUnchanged(path, version)
  }
  for (const folder of folders.toReversed()) {
    await rmdir(folder).catch(() => {})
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
      created.folders.push(dstPath)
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

/** Returns which file it wrote. A failed copy removes that file, never one another app put at its name. */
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
    let written: BigIntStats | undefined
    try {
      await destinationHandle.writeFile(sourceHandle.createReadStream())
      written = await destinationHandle.stat({ bigint: true })
      // Network shares and full disks can report a lost write only here.
      await destinationHandle.close()
      // Windows can settle the file's time only on close.
      const closed = await lstatBigInt(dstPath).catch(() => null)
      const isStillOurs = closed?.ino === written.ino && closed.dev === written.dev
      return fileVersionOf(isStillOurs ? closed : written)
    } catch (error) {
      written ??= await destinationHandle.stat({ bigint: true }).catch(() => undefined)
      await destinationHandle.close().catch(() => {})
      if (written) {
        await removeFileIfUnchanged(dstPath, fileVersionOf(written))
      }
      throw error
    }
  } finally {
    await sourceHandle.close().catch(() => {})
  }
}
