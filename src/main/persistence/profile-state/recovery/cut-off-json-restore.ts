import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import * as z from 'zod'
import {
  ProfileStateRecoveryCommandError,
  type ProfileStateExportsResult
} from '#shared/orca-profiles/profile-state-recovery-command'
import { lazyZodSchema } from '#shared/schema/lazy-zod-schema'
import { durableWriteTempPath, writeFileDurableSync } from '../../../filesystem/durable-file-write'
import {
  hasProfileStateAuthorityMarker,
  jsonRestoreRecordPath
} from '../database/profile-state-authority-marker'
import { hasProfileStateDatabaseFiles } from '../database/profile-state-storage-classification'
import { profileStateJsonExportPath } from '../legacy-json/profile-state-export-path'

const recordSchema = lazyZodSchema(() =>
  z.object({
    v: z.literal(1),
    revision: z.number().int().positive(),
    /** Of the JSON that took the profile's place. */
    sha256: z.string().regex(/^[0-9a-f]{64}$/)
  })
)

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

/** Written whole or not at all, once the JSON is in place and before the database goes. */
export function recordJsonRestore(databaseFile: string, revision: number, json: string): void {
  const path = jsonRestoreRecordPath(databaseFile)
  const record: z.infer<typeof recordSchema> = { v: 1, revision, sha256: sha256(json) }
  writeFileDurableSync(durableWriteTempPath(path), path, JSON.stringify(record))
}

export type CutOffJsonRestore = {
  /** What it had already put back. */
  json: string
  revision: number
  /** Where to go on from: the export, or the restored JSON once only that is left. */
  exportPath: string
}

/** The restore that was cut off after it began to take the database away, as its record says. Null
 *  without a record that fits what is there, so a database lost another way still stops the command.
 *  Throws, before anything is changed, where a new restore couldn't be recorded. */
export function cutOffJsonRestore({
  dataFile,
  databaseFile,
  exportPaths,
  backups
}: ProfileStateExportsResult): CutOffJsonRestore | null {
  const record = readRecord(jsonRestoreRecordPath(databaseFile))
  if (!record || existsSync(databaseFile) || !existsSync(dataFile)) {
    return null
  }
  const json = readFileSync(dataFile, 'utf8')
  if (record.sha256 !== sha256(json)) {
    return null
  }
  const { revision } = record
  const exportPath = profileStateJsonExportPath(dataFile, revision)
  if (exportPaths.includes(exportPath)) {
    return { json, revision, exportPath }
  }
  // Its export goes last, so nothing else may be left.
  const isRestored =
    exportPaths.length === 0 &&
    backups.length === 0 &&
    !hasProfileStateDatabaseFiles(databaseFile) &&
    !hasProfileStateAuthorityMarker(databaseFile)
  return isRestored ? { json, revision, exportPath: dataFile } : null
}

function readRecord(path: string): z.infer<typeof recordSchema> | null {
  try {
    return recordSchema.safeParse(JSON.parse(readFileSync(path, 'utf8'))).data ?? null
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'EISDIR') {
      throw new ProfileStateRecoveryCommandError(
        'runtime_error',
        `A folder is in the way at ${path}. Move it somewhere else and run the command again. Nothing was changed.`
      )
    }
    return null
  }
}
