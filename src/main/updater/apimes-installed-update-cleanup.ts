// APIMes fork layer (docs/apimes/FORK.md): delete the update package once it is installed.
// electron-updater keeps the downloaded package in `<cache>/<app>-updater/pending` until the next
// update replaces it (100–200 MB). When an update finishes downloading we note its version and
// file; on a later launch running that version or newer, the install succeeded and the file goes.
// A download not yet installed (the app still runs an older version) is left alone, and only that
// one file (with the update-info.json naming it) is removed, so a newer download in the same
// folder is never touched.
import { app } from 'electron'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { compareVersions } from './releases/updater-fallback'

const RECORD_FILE = 'apimes-downloaded-update.json'
const UPDATE_INFO_FILE = 'update-info.json'

type DownloadedUpdateRecord = { version: string; file: string }

/** Only files inside electron-updater's own `…-updater/pending` folder are ever removed. */
export function isInUpdaterPendingDir(file: string): boolean {
  const dir = dirname(file)
  return basename(dir) === 'pending' && basename(dirname(dir)).endsWith('-updater')
}

export async function recordDownloadedUpdate(
  userDataDir: string,
  update: { version: string; downloadedFile: string }
): Promise<void> {
  if (!isInUpdaterPendingDir(update.downloadedFile)) {
    return
  }
  const record: DownloadedUpdateRecord = { version: update.version, file: update.downloadedFile }
  await writeFile(join(userDataDir, RECORD_FILE), JSON.stringify(record))
}

/** The update-downloaded hook: records the package; never throws into the updater. */
export function noteDownloadedUpdate(update: { version: string; downloadedFile: string }): void {
  if (typeof app?.getPath !== 'function') {
    return
  }
  void recordDownloadedUpdate(app.getPath('userData'), update).catch(() => {})
}

function readField(value: unknown, key: string): string | null {
  if (typeof value !== 'object' || value === null) {
    return null
  }
  const field = Object.entries(value).find(([name]) => name === key)?.[1]
  return typeof field === 'string' ? field : null
}

async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, 'utf8'))
}

/** Removes the installed update's package; returns the file it removed, if any. */
export async function deleteInstalledUpdatePackage(
  userDataDir: string,
  runningVersion: string
): Promise<string | null> {
  const recordPath = join(userDataDir, RECORD_FILE)
  let stored: unknown
  try {
    stored = await readJson(recordPath)
  } catch {
    return null
  }
  const version = readField(stored, 'version')
  const file = readField(stored, 'file')
  if (version && compareVersions(runningVersion, version) < 0) {
    // Downloaded but not installed yet: the package is still needed.
    return null
  }
  await rm(recordPath, { force: true })
  if (!version || !file || !isInUpdaterPendingDir(file)) {
    return null
  }
  await rm(file, { force: true })
  const infoPath = join(dirname(file), UPDATE_INFO_FILE)
  const info = await readJson(infoPath).catch(() => null)
  if (readField(info, 'fileName') === basename(file)) {
    await rm(infoPath, { force: true })
  }
  return file
}
