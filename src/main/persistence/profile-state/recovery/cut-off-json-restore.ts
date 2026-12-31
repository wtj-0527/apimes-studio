import { existsSync, readFileSync } from 'node:fs'
import type { ProfileStateExportsResult } from '#shared/orca-profiles/profile-state-recovery-command'
import { hasProfileStateAuthorityMarker } from '../database/profile-state-authority-marker'
import { hasProfileStateDatabaseFiles } from '../database/profile-state-storage-classification'
import { withSameAccountOffInJson } from './same-account-switch-recovery'

export type CutOffJsonRestore = {
  /** What it had already put back. */
  json: string
  /** Null once only that is left. */
  revision: number | null
}

/** The restore of a JSON export that was cut off after the database went, which is only after the JSON
 *  took its place. Null when there is none, so a database lost another way still stops the command. */
export function cutOffJsonRestore({
  dataFile,
  databaseFile,
  exportPaths,
  backups
}: ProfileStateExportsResult): CutOffJsonRestore | null {
  if (existsSync(databaseFile) || !existsSync(dataFile)) {
    return null
  }
  const json = readFileSync(dataFile, 'utf8')
  // The restored export goes last.
  const exportPath = exportPaths[0]
  if (exportPath === undefined) {
    const isDone =
      backups.length === 0 &&
      !hasProfileStateDatabaseFiles(databaseFile) &&
      !hasProfileStateAuthorityMarker(databaseFile)
    return isDone ? { json, revision: null } : null
  }
  const exported = readFileSync(exportPath, 'utf8')
  return json === exported || json === withSameAccountOffInJson(exported)
    ? { json, revision: Number(/(\d+)\.json$/.exec(exportPath)?.[1]) }
    : null
}
