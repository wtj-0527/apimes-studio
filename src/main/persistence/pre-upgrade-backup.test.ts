import {
  mkdtempSync,
  mkdirSync,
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
import { backupBeforeUpgrade } from './pre-upgrade-backup'

const temp = () => mkdtempSync(join(tmpdir(), 'apimes-upgrade-'))
let root: string
afterEach(() => rmSync(root, { recursive: true, force: true }))

it('captures committed WAL rows, row IDs, settings and modes once per source', () => {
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
    backupBeforeUpgrade(root, '0.0.4')
    for (const db of opened) {
      db.exec("UPDATE messages SET body='after'")
    }
    backupBeforeUpgrade(root, '0.0.4')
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
