import { lstatSync } from 'node:fs'
import { basename, dirname, join, sep } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { legacyDestinationFileIdentity } from '../native-chat/agent-session-journal/legacy-retirement/journal-legacy-retirement-files'
import {
  JOURNAL_LEGACY_RETIREMENT,
  isLegacyProofLayout
} from '../native-chat/agent-session-journal/legacy-retirement/journal-legacy-retirement-state'
import { isTransientSqliteContention } from '../sqlite/sqlite-read-failure'
import { isRecord } from '../../shared/validation/record'
import { dbName } from './pre-upgrade-backup'
import { AGENT_IDENTITY_SCHEMA_VERSION } from '../agent-hooks/identity/agent-provider-key'
import { BOT_ITEMS_SCHEMA_VERSION } from '../bots/bot-items-schema-version'
import {
  JOURNAL_DOMAIN_SCHEMA_VERSION,
  JOURNAL_DB_SCHEMA_VERSION,
  JOURNAL_DB_OLDEST_RELEASED_VERSION
} from '../native-chat/agent-session-journal/database/journal-database-schema'
import { SCHEMA_VERSION } from '../runtime/orchestration/db/contract-constants'
import Database from '../sqlite/sync-database'
import { PROFILE_STATE_DATABASE_SCHEMA_VERSION } from './profile-state/database/profile-state-database-schema'

const migrationCopy = 'profile-state.db.pre-migration.db'
const journal = 'agent-session-journal.db'
const domain = 'agent-session-domain.db'
const versions = new Map([
  ['profile-state.db', PROFILE_STATE_DATABASE_SCHEMA_VERSION],
  ['agent-identities.db', AGENT_IDENTITY_SCHEMA_VERSION],
  ['orchestration.db', SCHEMA_VERSION],
  [domain, JOURNAL_DOMAIN_SCHEMA_VERSION],
  [journal, JOURNAL_DB_SCHEMA_VERSION],
  ['bot-items.sqlite', BOT_ITEMS_SCHEMA_VERSION],
  ['bot-work.sqlite', 0]
])

const disposable = new Set([
  'declarative_performance_observer.db',
  'agent-model-catalog.db',
  'apimes-studio-github-cache.db',
  'session-search.sqlite',
  'last-status.db',
  'mobile-notification-dismissals.db'
])

function verify(condition: unknown): asserts condition {
  if (!condition) {
    throw new Error('Upgrade database verification failed')
  }
}

function verifyRetirement(db: Database.Database, path: string) {
  const raw = db
    .prepare('SELECT value FROM agent_session_store_meta WHERE key=?')
    .get(JOURNAL_LEGACY_RETIREMENT)?.value
  verify(typeof raw === 'string')
  const record: unknown = JSON.parse(raw)
  verify(
    isRecord(record) &&
      record.version === 2 &&
      record.phase === 'retiring' &&
      isLegacyProofLayout(record.layout) &&
      typeof record.proof === 'string' &&
      record.store === legacyDestinationFileIdentity(lstatSync(path, { bigint: true }))
  )
  const receipt: unknown = JSON.parse(record.proof)
  verify(
    isRecord(receipt) &&
      receipt.disposition === 'copied-source' &&
      isRecord(receipt.main) &&
      isRecord(receipt.wal)
  )
}

function livePath(root: string, file: string) {
  let parent = root
  for (const part of file.split(sep).slice(0, -1)) {
    parent = join(parent, part)
    verify(lstatSync(parent).isDirectory())
  }
  return join(root, file)
}

function checkDatabase(
  root: string,
  file: string,
  retired: boolean,
  stage: (name: string) => void
) {
  stage('live database files')
  const path = livePath(root, file)
  const stat = lstatSync(path)
  verify(stat.isFile() && stat.nlink === 1 && stat.size > 0)
  for (const suffix of ['-wal', '-shm', '-journal']) {
    const sidecar = lstatSync(path + suffix, { throwIfNoEntry: false })
    verify(!sidecar || (sidecar.isFile() && sidecar.nlink === 1))
  }
  stage('live database open')
  const db = new Database(path, { fileMustExist: true, timeout: 75 })
  try {
    // Release the writer probe before scanning a consistent read snapshot.
    stage('live database writer probe')
    db.exec('BEGIN IMMEDIATE; ROLLBACK; BEGIN')
    stage('live database schema')
    const version = db.pragma('user_version', { simple: true })
    const name = basename(file)
    verify(
      (name === migrationCopy &&
        typeof version === 'number' &&
        version >= 0 &&
        version <= PROFILE_STATE_DATABASE_SCHEMA_VERSION) ||
        version === versions.get(name) ||
        (name === journal && version === JOURNAL_DB_OLDEST_RELEASED_VERSION)
    )
    if (name === 'bot-work.sqlite') {
      // The work store uses additive columns without a user_version bump.
      db.prepare('SELECT bot_id, external_id, task_id, dispatch_id FROM bot_work LIMIT 0').all()
    }
    if (retired) {
      stage('journal retirement')
      verifyRetirement(db, path)
    }
    stage('live database integrity')
    verify(
      db.pragma('page_count', { simple: true }) !== 0 &&
        db.pragma('integrity_check', { simple: true }) === 'ok'
    )
  } finally {
    db.close()
  }
}

export async function checkUpgradeDatabases(
  root: string,
  files: string[],
  stage: (name: string) => void = () => {}
) {
  stage('database classification')
  const required = new Set<string>()
  const retired = new Set<string>()
  for (const file of files) {
    const name = basename(file)
    if (
      !dbName.test(name) ||
      disposable.has(name) ||
      /^session-parse-cache(?:\.v\d+)?\.sqlite$/.test(name)
    ) {
      continue
    }
    if (name === migrationCopy) {
      // A pre-migration copy can retain an earlier schema. Require both it and its live sibling.
      verify(files.includes(join(dirname(file), 'profile-state.db')))
      required.add(file)
      continue
    }
    verify(versions.has(name))
    if (name === journal) {
      const path = livePath(root, file)
      if (!lstatSync(path, { throwIfNoEntry: false })) {
        for (const suffix of ['-wal', '-shm', '-journal']) {
          verify(!lstatSync(path + suffix, { throwIfNoEntry: false }))
        }
        const replacement = join(dirname(file), domain)
        required.add(replacement)
        retired.add(replacement)
        continue
      }
    }
    required.add(file)
  }
  for (const file of required) {
    for (let attempt = 0; ; attempt++) {
      try {
        checkDatabase(root, file, retired.has(file), stage)
        break
      } catch (error) {
        if (attempt >= 2 || !isTransientSqliteContention(error)) {
          throw error
        }
        await delay(25)
      }
    }
  }
}
