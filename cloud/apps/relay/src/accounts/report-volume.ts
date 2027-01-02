import { closeSync, existsSync, lstatSync, openSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

// Keep the journal itself locked, including during a downgrade and database shutdown.
export function claimReportVolume(
  directory: string,
  cell: string,
  env: NodeJS.ProcessEnv,
  initialize: boolean
) {
  const path = join(directory, 'relay-reports.sqlite')
  const generation = env.APIMES_STUDIO_RELAY_JOURNAL_GENERATION
  const legacy = !env.APIMES_STUDIO_RELAY_BATCH_V1 || env.APIMES_STUDIO_RELAY_BATCH_V1 === '0'
  if (initialize) {
    if (generation || legacy) {
      throw new Error('initialize only a fresh, unpinned v1 journal')
    }
    closeSync(openSync(path, 'wx', 0o600))
  } else if (!generation) {
    if (legacy && !existsSync(path)) {
      return undefined
    }
    throw new Error('pin the report journal generation outside the volume')
  }
  const file = lstatSync(path)
  if (!file.isFile() || file.nlink !== 1) {
    throw new Error('expected a private report journal file')
  }
  const db = new DatabaseSync(path)
  try {
    db.exec('PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE; COMMIT')
    if (!initialize) {
      const sender = db.prepare('SELECT cell,generation FROM sender WHERE id=1').get()
      if (sender?.cell !== cell || sender.generation !== generation) {
        throw new Error('wrong report journal cell or generation')
      }
      if ((legacy || env.APIMES_STUDIO_RELAY_MULTI !== '1') &&
          db.prepare("SELECT 1 FROM sqlite_master WHERE name='peer_notes'").get() &&
          db.prepare("SELECT 1 FROM peer_notes WHERE name IN ('registry','sealed')").get()) {
        throw new Error('registry volume requires fleet-aware recovery')
      }
      if (
        legacy &&
        db
          .prepare(
            'SELECT 1 FROM queue UNION ALL SELECT 1 FROM inbound WHERE confirmed=0 UNION ALL SELECT 1 FROM desktop_tail LIMIT 1'
          )
          .get()
      ) {
        throw new Error('cannot downgrade with pending reports')
      }
    }
    process.once('exit', () => { if (db.isOpen) { db.close() } })
    return legacy ? undefined : db
  } catch (error) {
    db.close()
    throw error
  }
}
