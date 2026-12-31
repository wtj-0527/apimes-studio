import { lstatSync, rmSync } from 'node:fs'
import { durableWriteTempPath, writeFileDurableSync } from '../../../filesystem/durable-file-write'

export function profileStateAuthorityMarkerPath(databaseFile: string): string {
  return `${databaseFile}.authority`
}

/** Any entry at the reserved path proves this is not an untouched JSON or fresh profile. */
export function hasProfileStateAuthorityMarker(databaseFile: string): boolean {
  try {
    lstatSync(profileStateAuthorityMarkerPath(databaseFile))
    return true
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return false
    }
    throw error
  }
}

/** Says that the restore of a JSON export has begun to take this database away (cut-off-json-restore.ts). */
export function jsonRestoreRecordPath(databaseFile: string): string {
  return `${databaseFile}.restoring`
}

const FOLDER_CODES: readonly unknown[] = ['ERR_FS_EISDIR', 'EISDIR']

export function clearJsonRestoreRecord(databaseFile: string): void {
  try {
    rmSync(jsonRestoreRecordPath(databaseFile), { force: true })
  } catch (error) {
    // A folder there is no record, and must not keep the profile from opening.
    if (!(error instanceof Error && 'code' in error && FOLDER_CODES.includes(error.code))) {
      throw error
    }
  }
}

/** Establish once before admitting SQLite writes; the marker carries no mutable state. */
export function ensureProfileStateAuthorityMarker(databaseFile: string): void {
  // Left by a restore that was given up on: this database, if lost later, was not taken away by it.
  clearJsonRestoreRecord(databaseFile)
  if (hasProfileStateAuthorityMarker(databaseFile)) {
    return
  }
  const path = profileStateAuthorityMarkerPath(databaseFile)
  writeFileDurableSync(durableWriteTempPath(path), path, 'sqlite\n')
}
