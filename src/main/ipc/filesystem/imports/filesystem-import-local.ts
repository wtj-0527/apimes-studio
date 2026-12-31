import { basename, join, resolve, dirname } from 'node:path'
import { lstat } from '../../../filesystem/asar-transparent-fs'
import { isENOENT } from '../../../filesystem/local-file-io/filesystem-path-containment'
import { classifyImportSource } from './filesystem-import-source-stat'
import { deconflictCopyName } from '#shared/file-import/import-copy-name'
import type { ImportItemResult } from '#shared/file-import/filesystem-import-result'
import { errorMessage } from '#shared/errors/error-message'
import {
  copyLocalFileNoFollow,
  preScanForSymlinks,
  recursiveCopyDir
} from './filesystem-import-local-tree-copy'
import { errnoCodeOrUnknown } from '#shared/errors/errno-code'
import { assertWindowsUsableEntryName } from '../../../filesystem/windows-entry-name'
import {
  canHardLinkBeside,
  createSiblingTransferPath,
  OtherAppChangedFileError,
  promoteDownloadedFileWithoutOverwrite,
  removeFileIfUnchanged
} from '../downloads/filesystem-download-promotion'

export async function importOneSource(
  sourcePath: string,
  destDir: string,
  reservedNames: Set<string>
): Promise<ImportItemResult> {
  const resolvedSource = resolve(sourcePath)

  const classified = await classifyImportSource(sourcePath, resolvedSource)
  if ('rejection' in classified) {
    return classified.rejection
  }
  const isDir = classified.stat.isDirectory()

  // Any error here fails this item only, so the rest of the drop still arrives.
  try {
    // Reject symlinks before creating destinations to avoid partially copied trees.
    if (isDir && (await preScanForSymlinks(resolvedSource))) {
      return { sourcePath, status: 'skipped', reason: 'symlink' }
    }

    const originalName = basename(resolvedSource)
    const nextFreePath = async (): Promise<string> =>
      join(
        destDir,
        await deconflictCopyName(
          originalName,
          (n) => nameExists(destDir, n).then((exists) => exists || reservedNames.has(n)),
          { isDirectory: isDir }
        )
      )
    let destPath = await nextFreePath()

    if (isDir) {
      await noteWhatMayBeLeft(destPath, recursiveCopyDir(resolvedSource, destPath))
    } else {
      destPath = await importFile(resolvedSource, destPath, nextFreePath)
    }

    return {
      sourcePath,
      status: 'imported',
      destPath,
      kind: isDir ? 'directory' : 'file',
      renamed: basename(destPath) !== originalName
    }
  } catch (error) {
    return {
      sourcePath,
      status: 'failed',
      reason: errorMessage(error)
    }
  }
}

/** Returns where the file went: the next free name when another app took `destPath` meanwhile. */
async function importFile(
  sourcePath: string,
  destPath: string,
  nextFreePath: () => Promise<string>
): Promise<string> {
  assertWindowsUsableEntryName(destPath)
  if (!(await canHardLinkBeside(destPath))) {
    await noteWhatMayBeLeft(destPath, copyLocalFileNoFollow(sourcePath, destPath))
    return destPath
  }
  const stagedPath = createSiblingTransferPath(destPath, 'import')
  const staged = await copyLocalFileNoFollow(sourcePath, stagedPath)
  try {
    const placed = await promoteDownloadedFileWithoutOverwrite(
      stagedPath,
      destPath,
      nextFreePath,
      undefined,
      staged
    )
    return placed.path
  } catch (error) {
    await removeFileIfUnchanged(stagedPath, staged)
    throw error
  }
}

/** A failed copy keeps anything it can't be sure is its own, so the message says where to look. */
async function noteWhatMayBeLeft(destPath: string, copy: Promise<unknown>): Promise<void> {
  try {
    await copy
  } catch (error) {
    if (errnoCodeOrUnknown(error) === 'EEXIST') {
      throw new Error('Another app took the name during the import. Its file was left as it is.', {
        cause: error
      })
    }
    if (error instanceof OtherAppChangedFileError) {
      throw error
    }
    if (await nameExists(dirname(destPath), basename(destPath)).catch(() => false)) {
      throw new Error(`${errorMessage(error)}. An incomplete import may be left at ${destPath}.`, {
        cause: error
      })
    }
    throw error
  }
}

async function nameExists(dir: string, name: string): Promise<boolean> {
  try {
    await lstat(join(dir, name))
    return true
  } catch (error) {
    if (isENOENT(error)) {
      return false
    }
    throw error
  }
}
