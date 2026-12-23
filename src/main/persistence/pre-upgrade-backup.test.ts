import {
  mkdtempSync,
  mkdirSync,
  readdirSync,
  symlinkSync,
  readFileSync,
  writeFileSync,
  rmSync,
  existsSync,
  statSync,
  chmodSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { it, expect, afterEach } from 'vitest'
import Database from '../sqlite/sync-database'
import { backupBeforeUpgrade, retryUpgradeBackup } from './pre-upgrade-backup'

const temp = () => mkdtempSync(join(tmpdir(), 'apimes-upgrade-'))
let root: string
afterEach(() => rmSync(root, { recursive: true, force: true }))

it('captures committed WAL rows, row IDs, settings and modes once across nightly and stable builds', () => {
  root = temp()
  const profile = join(root, 'profiles', 'pilot')
  mkdirSync(profile, { recursive: true })
  const backup = join(root, 'upgrade-backups', 'from-pre-0.0.4')
  const dbs = [
    'orchestration.db',
    'agent-session-domain.db',
    'agent-session-journal.db',
    'bot-items.sqlite',
    'bot-work.sqlite',
    'profiles/pilot/profile-state.db'
  ]
  const opened = dbs.map((file) => {
    const path = join(root, file)
    const db = new Database(path)
    db.exec(
      "PRAGMA journal_mode=WAL;PRAGMA wal_autocheckpoint=0;CREATE TABLE messages(body TEXT);INSERT INTO messages(rowid,body) VALUES (42,'before')"
    )
    chmodSync(path, 0o640)
    return db
  })
  try {
    writeFileSync(join(profile, 'apimes-studio-data.json'), '{}')
    backupBeforeUpgrade(root, '0.0.4-nightly.1')
    for (const db of opened) {
      db.exec("UPDATE messages SET body='after'")
    }
    backupBeforeUpgrade(root, '0.0.4-nightly.2')
    backupBeforeUpgrade(root, '0.0.4')
    expect(readdirSync(join(root, 'upgrade-backups')).sort()).toEqual(['from-pre-0.0.4', 'version'])
    expect(readFileSync(join(backup, 'profiles/pilot/apimes-studio-data.json'), 'utf8')).toBe('{}')
    for (const file of dbs) {
      const path = join(backup, file)
      expect(existsSync(`${path}-wal`)).toBe(false)
      if (process.platform !== 'win32') {
        expect(statSync(path).mode & 0o777).toBe(0o640)
      }
      const db = new Database(path, { readonly: true })
      try {
        expect(db.prepare('SELECT rowid,body FROM messages').get()).toEqual({
          rowid: 42,
          body: 'before'
        })
      } finally {
        db.close()
      }
    }
  } finally {
    for (const db of opened) {
      db.close()
    }
  }
})

it('does not publish a partial snapshot or consume the retry on invalid input', () => {
  root = temp()
  const file = join(root, 'profile-state.db')
  writeFileSync(file, 'unreadable database')
  expect(() => backupBeforeUpgrade(root, '0.0.4')).toThrow()
  expect(readFileSync(file, 'utf8')).toBe('unreadable database')
  expect(existsSync(join(root, 'upgrade-backups', 'version'))).toBe(false)
  rmSync(file)
  const db = new Database(file)
  db.exec('CREATE TABLE test (id INTEGER)')
  db.close()
  backupBeforeUpgrade(root, '0.0.4')
  expect(existsSync(join(root, 'upgrade-backups/from-pre-0.0.4/profile-state.db'))).toBe(true)
})

it('waits for a previous service writer and snapshots its commit while the connection stays open', async () => {
  root = temp()
  const service = new Database(join(root, 'orchestration.db'))
  try {
    service.exec(
      'PRAGMA journal_mode=WAL; CREATE TABLE items(id INTEGER); BEGIN IMMEDIATE; INSERT INTO items VALUES(42)'
    )
    const pending = retryUpgradeBackup(root, '0.0.4')
    service.exec('COMMIT')
    await pending
    const copy = new Database(join(root, 'upgrade-backups/from-pre-0.0.4/orchestration.db'), {
      readonly: true
    })
    try {
      expect(copy.prepare('SELECT id FROM items').get()).toEqual({ id: 42 })
    } finally {
      copy.close()
    }
  } finally {
    service.close()
  }
})

it('never snapshots migrated data after an explicit skip', () => {
  root = temp()
  writeFileSync(join(root, 'upgrade-0.0.4-skipped'), '')
  writeFileSync(join(root, 'profile-state.db'), 'invalid')
  backupBeforeUpgrade(root, '0.0.4-nightly.2')
  expect(existsSync(join(root, 'upgrade-backups'))).toBe(false)
})

it('does not follow linked profile storage and allows a retry after repair', () => {
  root = temp()
  const folder = join(root, 'original')
  const link = join(root, 'profiles')
  mkdirSync(folder)
  symlinkSync(folder, link, process.platform === 'win32' ? 'junction' : 'dir')
  expect(() => backupBeforeUpgrade(root, '0.0.4')).toThrow('linked profile storage')
  expect(existsSync(join(root, 'upgrade-backups/version'))).toBe(false)
  rmSync(link)
  backupBeforeUpgrade(root, '0.0.4')
  expect(existsSync(join(root, 'upgrade-backups/version'))).toBe(true)
})
