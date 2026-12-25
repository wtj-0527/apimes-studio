import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import Database from '../sqlite/sync-database'
import { captureJournalLegacySourceReceipt } from '../native-chat/agent-session-journal/database/journal-legacy-source-capture'
import { backupBeforeUpgrade } from './pre-upgrade-backup'
import { cleanupUpgradeBackup } from './upgrade-backup-cleanup'
import { checkUpgradeDatabases } from './upgrade-database-checks'

let root: string
let snapshot: string
let due: number
const journal = 'agent-session-journal.db'
const domain = 'agent-session-domain.db'
const parseCache = join('ai-vault', 'session-parse-cache.v10.sqlite')
const chromium = 'declarative_performance_observer.db'
const inventory = new Map([
  ['agent-model-catalog.db', 0],
  ['apimes-studio-github-cache.db', 0],
  [parseCache, 0],
  [join('ai-vault', 'session-search.sqlite'), 0],
  [chromium, 0],
  ['mobile-notification-dismissals.db', 0],
  [join('agent-hooks', 'last-status.db'), 0],
  ['bot-work.sqlite', 0],
  ['profile-state.db', 3],
  ['orchestration.db', 58],
  [domain, 2],
  [journal, 3],
  ['bot-items.sqlite', 8],
  [join('agent-hooks', 'agent-identities.db'), 1]
])

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'apimes-nightly-backup-'))
  for (const [file, version] of inventory) {
    const path = join(root, file)
    mkdirSync(dirname(path), { recursive: true })
    const db = new Database(path)
    try {
      db.exec(`PRAGMA user_version=${version}; CREATE TABLE records(id INTEGER)`)
      if (file === 'bot-work.sqlite') {
        db.exec(
          'CREATE TABLE bot_work(bot_id TEXT, external_id TEXT, task_id TEXT, dispatch_id TEXT)'
        )
      }
      if (file === domain) {
        db.exec('CREATE TABLE agent_session_store_meta(key TEXT PRIMARY KEY,value TEXT)')
      }
    } finally {
      db.close()
    }
  }
  backupBeforeUpgrade(root, '0.0.4-nightly.297')
  snapshot = join(root, 'upgrade-backups', 'from-pre-0.0.4')
  const manifest = join(snapshot, 'manifest.json')
  const data = JSON.parse(readFileSync(manifest, 'utf8'))
  delete data.completedAt
  writeFileSync(manifest, JSON.stringify(data))
  due = Math.ceil(statSync(manifest).mtimeMs) + 31 * 86400000
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

it('expires the nightly snapshot with Chromium exclusively locked and v10 caches gone', async () => {
  const owner = new Database(join(root, chromium))
  try {
    owner.exec('BEGIN EXCLUSIVE')
    renameSync(join(root, parseCache), join(root, 'ai-vault', 'session-parse-cache.v11.sqlite'))
    rmSync(join(root, 'agent-hooks', 'last-status.db'))
    await cleanupUpgradeBackup(root, due)
    expect(existsSync(snapshot)).toBe(false)
  } finally {
    owner.close()
  }
})

it('retries a busy work store after its writer commits', async () => {
  const writer = new Database(join(root, 'bot-work.sqlite'))
  try {
    writer.exec('BEGIN IMMEDIATE')
    const checking = checkUpgradeDatabases(root, [...inventory.keys()])
    writer.exec('COMMIT')
    await checking
  } finally {
    writer.close()
  }
})

it.each([
  'profile-state.db',
  'orchestration.db',
  domain,
  journal,
  'bot-items.sqlite',
  'bot-work.sqlite',
  join('agent-hooks', 'agent-identities.db')
])('keeps the snapshot if %s disappears', async (file) => {
  rmSync(join(root, file))
  await expect(cleanupUpgradeBackup(root, due)).rejects.toThrow()
  expect(existsSync(join(snapshot, file))).toBe(true)
})

it('keeps the snapshot if the live work store is corrupt', async () => {
  writeFileSync(join(root, 'bot-work.sqlite'), 'damaged')
  await expect(cleanupUpgradeBackup(root, due)).rejects.toThrow()
  expect(existsSync(snapshot)).toBe(true)
})

it('accepts a retired journal only with the durable proof bound to the checked domain file', async () => {
  const proof = JSON.stringify(captureJournalLegacySourceReceipt(join(root, journal)))
  rmSync(join(root, journal))
  const path = join(root, domain)
  const stat = statSync(path, { bigint: true })
  for (const store of ['wrong', `${stat.dev}:${stat.ino}`]) {
    const db = new Database(path)
    try {
      db.prepare('INSERT OR REPLACE INTO agent_session_store_meta VALUES (?,?)').run(
        'journal.legacy-retirement.v2',
        JSON.stringify({ version: 2, phase: 'retiring', layout: 3, proof, store })
      )
    } finally {
      db.close()
    }
    if (store === 'wrong') {
      await expect(cleanupUpgradeBackup(root, due)).rejects.toThrow()
      expect(existsSync(snapshot)).toBe(true)
    } else {
      await cleanupUpgradeBackup(root, due)
      expect(existsSync(snapshot)).toBe(false)
    }
  }
})

it('fails closed on an unclassified database even at user_version zero', async () => {
  const db = new Database(join(root, 'unclassified.sqlite'))
  db.exec('CREATE TABLE records(id INTEGER)')
  db.close()
  await expect(checkUpgradeDatabases(root, ['unclassified.sqlite'])).rejects.toThrow()
})

it('retries replacement of the nightly without completedAt after contention and rotates migration copies', async () => {
  const base = join(root, 'upgrade-backups')
  const current = join(base, 'from-pre-0.0.5')
  const profile = join(root, 'profiles', 'pilot')
  mkdirSync(profile, { recursive: true })
  for (const name of ['profile-state.db', 'profile-state.db.pre-migration.db']) {
    const db = new Database(join(profile, name))
    db.exec('CREATE TABLE records(id INTEGER); PRAGMA user_version=3')
    db.close()
  }
  backupBeforeUpgrade(root, '0.0.5-nightly.324')
  const now = due - 30 * 86400000
  const writer = new Database(join(root, 'bot-work.sqlite'))
  try {
    writer.exec('BEGIN IMMEDIATE')
    await expect(cleanupUpgradeBackup(root, now)).rejects.toThrow()
    expect(existsSync(snapshot)).toBe(true)
  } finally {
    writer.close()
  }
  await cleanupUpgradeBackup(root, now)
  expect(existsSync(snapshot)).toBe(false)
  expect(existsSync(current)).toBe(true)
  backupBeforeUpgrade(root, '0.0.6')
  backupBeforeUpgrade(root, '0.0.10-nightly.1')
  await cleanupUpgradeBackup(root, now)
  expect(existsSync(current)).toBe(false)
  expect(existsSync(join(base, 'from-pre-0.0.6'))).toBe(false)
  const latest = join(base, 'from-pre-0.0.10')
  expect(existsSync(latest)).toBe(true)
  await cleanupUpgradeBackup(root, due)
  expect(existsSync(latest)).toBe(false)
})

it('retains the previous nightly when the replacement database is truncated', async () => {
  backupBeforeUpgrade(root, '0.0.5-nightly.324')
  writeFileSync(join(root, 'upgrade-backups', 'from-pre-0.0.5', domain), '')
  await expect(cleanupUpgradeBackup(root, due - 30 * 86400000)).rejects.toThrow()
  expect(existsSync(snapshot)).toBe(true)
})
