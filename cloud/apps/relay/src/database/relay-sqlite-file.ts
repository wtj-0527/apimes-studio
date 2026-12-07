import { existsSync, renameSync } from 'node:fs'
import { join } from 'node:path'

export const RELAY_SQLITE_FILE = 'apimes-relay.sqlite'
/** The file name before the APIMes rename; an existing one is moved, not abandoned. */
const LEGACY_SQLITE_FILE = 'orca-relay.sqlite'
const SQLITE_SIDE_FILES = ['', '-wal', '-shm']

/** The relay's SQLite path in dataDir, moving a database left under the old name. */
export function relaySqlitePath(dataDir: string): string {
  const path = join(dataDir, RELAY_SQLITE_FILE)
  const legacy = join(dataDir, LEGACY_SQLITE_FILE)
  if (!existsSync(path) && existsSync(legacy)) {
    for (const suffix of SQLITE_SIDE_FILES) {
      if (existsSync(legacy + suffix)) {
        renameSync(legacy + suffix, path + suffix)
      }
    }
  }
  return path
}
