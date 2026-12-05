import { createHash } from 'node:crypto'
import { readFileSync, realpathSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import {
  APIMES_DAEMON_LAUNCHER_FILENAME,
  APIMES_DAEMON_SERVER_ENTRY_FILENAME
} from './orcad-artifacts'
import {
  APIMES_DAEMON_STANDALONE_POSIX_EXECUTABLE,
  APIMES_DAEMON_STANDALONE_WINDOWS_EXECUTABLE
} from './orcad-standalone-executable'

export const APIMES_DAEMON_BUILD_HASH_LENGTH = 16

/** The launcher embeds its server digest, keeping the hash older clients calculate. */
export function hashOrcadLauncher(entryPath: string): string {
  const dir = dirname(entryPath)
  const candidates =
    basename(entryPath) === APIMES_DAEMON_LAUNCHER_FILENAME
      ? [
          join(dir, APIMES_DAEMON_STANDALONE_POSIX_EXECUTABLE),
          join(dir, APIMES_DAEMON_STANDALONE_WINDOWS_EXECUTABLE),
          entryPath
        ]
      : [entryPath]
  let entry: string | undefined
  let lastError: unknown
  for (const candidate of candidates) {
    try {
      entry = realpathSync(candidate)
      break
    } catch (error) {
      lastError = error
    }
  }
  if (entry === undefined) {
    throw lastError
  }
  const launcher =
    basename(entry) === APIMES_DAEMON_SERVER_ENTRY_FILENAME
      ? join(dirname(entry), APIMES_DAEMON_LAUNCHER_FILENAME)
      : entry
  return createHash('sha256')
    .update(readFileSync(launcher))
    .digest('hex')
    .slice(0, APIMES_DAEMON_BUILD_HASH_LENGTH)
}
