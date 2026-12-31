import { app } from 'electron'
import { lstat, readFile, stat } from 'node:fs/promises'
import { dirname, join, parse } from 'node:path'
import { isDefinitiveAbsence } from '#shared/errors/definitive-filesystem-absence'
import { withTimeout } from '#shared/concurrency/promise-timeout-fallback'
import { durableWriteTempPath, writeFileDurable } from '../../../filesystem/durable-file-write'

const FILE_NAME = 'last-download-folder.json'
// An unplugged drive or offline share must not hold the save dialog back.
const FOLDER_CHECK_MS = 1000

function recordPath(): string {
  return join(app.getPath('userData'), FILE_NAME)
}

async function lastDownloadFolder(): Promise<string | null> {
  try {
    const record: unknown = JSON.parse(await readFile(recordPath(), 'utf8'))
    if (
      typeof record !== 'object' ||
      record === null ||
      !('folder' in record) ||
      typeof record.folder !== 'string'
    ) {
      return null
    }
    const { folder } = record
    const usable = stat(folder).then(
      (entry) => entry.isDirectory(),
      () => false
    )
    return (await withTimeout(usable, FOLDER_CHECK_MS, false)) ? folder : null
  } catch {
    return null
  }
}

/** Where a save dialog starts: the folder last saved to while it exists, else Downloads. */
export async function downloadDialogPath(name: string): Promise<string> {
  return join((await lastDownloadFolder()) ?? app.getPath('downloads'), name)
}

export async function rememberDownloadFolder(destinationPath: string): Promise<void> {
  try {
    const record = JSON.stringify({ folder: dirname(destinationPath) })
    await writeFileDurable(durableWriteTempPath(recordPath()), recordPath(), record)
  } catch (error) {
    console.warn('[downloads] Could not remember the save folder:', error)
  }
}

/** A name free in Downloads: "report.pdf", else "report (1).pdf". */
export async function freeDownloadsPath(name: string): Promise<string> {
  const { name: stem, ext } = parse(name)
  for (let copy = 0; ; copy += 1) {
    const path = join(app.getPath('downloads'), copy === 0 ? name : `${stem} (${copy})${ext}`)
    const taken = await lstat(path).then(
      () => true,
      (error: unknown) => !isDefinitiveAbsence(error)
    )
    if (!taken || copy >= 999) {
      return path
    }
  }
}
