import { join } from 'node:path'

export const RELAY_SQLITE_FILE = 'apimes-relay.sqlite'

/** The relay's SQLite path in dataDir. */
export function relaySqlitePath(dataDir: string): string {
  return join(dataDir, RELAY_SQLITE_FILE)
}
