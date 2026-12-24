import fs, {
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
import { it, expect, afterEach, vi } from 'vitest'
import { cleanupUpgradeBackup } from './upgrade-backup-cleanup'
import Database from '../sqlite/sync-database'
import { backupBeforeUpgrade, retryUpgradeBackup } from './pre-upgrade-backup'

const temp = () => mkdtempSync(join(tmpdir(), 'apimes-upgrade-'))
let root: string
afterEach(() => rmSync(root, { recursive: true, force: true }))

it.each(['0.0.4-nightly.1', '0.0.4-test.42'])('backs up once from %s to stable', (version) => {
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
    backupBeforeUpgrade(root, version)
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

function installed() {
  root = temp()
  const live = join(root, 'profile-state.db')
  const db = new Database(live)
  db.exec('CREATE TABLE settings (id INTEGER); PRAGMA user_version=3')
  db.close()
  writeFileSync(join(root, 'apimes-studio-data.json'), '{}')
  backupBeforeUpgrade(root, '0.0.4-test.1')
  const base = join(root, 'upgrade-backups')
  const snapshot = join(base, 'from-pre-0.0.4')
  const marker = join(base, 'version')
  const manifest = join(snapshot, 'manifest.json')
  const due =
    Math.ceil(
      Math.max(
        statSync(marker).mtimeMs,
        statSync(manifest).mtimeMs,
        JSON.parse(readFileSync(manifest, 'utf8')).completedAt
      )
    ) +
    30 * 86400000
  return { live, base, snapshot, marker, manifest, due }
}

it('retains one test snapshot through stable until 30 days and never backs up again', async () => {
  const { base, snapshot, marker, manifest, due } = installed()
  const original = readFileSync(manifest, 'utf8')
  backupBeforeUpgrade(root, '0.0.4')
  await cleanupUpgradeBackup(root, due - 86400000)
  expect(readFileSync(manifest, 'utf8')).toBe(original)
  expect(JSON.parse(original).completedAt).toBeGreaterThan(0)
  await cleanupUpgradeBackup(root, due)
  expect(existsSync(snapshot)).toBe(false)
  await retryUpgradeBackup(root, '0.0.4')
  expect(readFileSync(marker, 'utf8')).toBe('0.0.4-test.1')
  expect(readdirSync(base)).toEqual(['version'])
})

it('ages an old manifest from the later file timestamp', async () => {
  const { manifest, snapshot } = installed()
  const data = JSON.parse(readFileSync(manifest, 'utf8'))
  delete data.completedAt
  writeFileSync(manifest, JSON.stringify(data))
  const due = Math.ceil(statSync(manifest).mtimeMs) + 30 * 86400000
  await cleanupUpgradeBackup(root, due - 1)
  expect(existsSync(snapshot)).toBe(true)
  await cleanupUpgradeBackup(root, due)
  expect(existsSync(snapshot)).toBe(false)
})

it.each([
  'missing marker',
  'bad marker',
  'future',
  'corrupt',
  'damaged page',
  'old schema',
  'unknown file',
  'traversal',
  'linked directory',
  'pending',
  'locked'
])('retains the entire snapshot on %s', async (reason) => {
  const { live, base, snapshot, marker, manifest, due } = installed()
  const data = JSON.parse(readFileSync(manifest, 'utf8'))
  let writer: Database.Database | undefined
  if (reason === 'missing marker') {
    rmSync(marker)
    backupBeforeUpgrade(root, '0.0.4')
  }
  if (reason === 'bad marker') {
    writeFileSync(marker, 'broken')
  }
  if (reason === 'future' || reason === 'traversal') {
    if (reason === 'future') {
      data.completedAt = due + 1
    } else {
      data.files.push('../other.db')
    }
    writeFileSync(manifest, JSON.stringify(data))
  }
  if (reason === 'corrupt') {
    writeFileSync(live, 'corrupt')
  }
  if (reason === 'damaged page') {
    const bytes = readFileSync(live)
    bytes[bytes.readUInt16BE(16)] = 0
    writeFileSync(live, bytes)
  }
  if (reason === 'old schema' || reason === 'locked') {
    writer = new Database(live)
    writer.exec(reason === 'locked' ? 'BEGIN IMMEDIATE' : 'PRAGMA user_version=2')
  }
  if (reason === 'unknown file') {
    writeFileSync(join(snapshot, 'notes'), 'keep')
  }
  if (reason === 'pending') {
    mkdirSync(join(base, '.pending-writing'))
  }
  if (reason === 'linked directory') {
    fs.renameSync(snapshot, join(base, 'manual'))
    symlinkSync(join(base, 'manual'), snapshot, process.platform === 'win32' ? 'junction' : 'dir')
  }
  try {
    await expect(
      cleanupUpgradeBackup(root, due + (reason === 'future' ? 0 : 1000))
    ).rejects.toThrow()
    expect(existsSync(join(snapshot, 'profile-state.db'))).toBe(true)
    expect(existsSync(manifest)).toBe(true)
  } finally {
    writer?.close()
  }
})

it.each(['renameSync', 'unlinkSync'] as const)(
  'retries a Windows sharing failure during %s without publishing partial data',
  async (operation) => {
    const { base, snapshot, due } = installed()
    const busy = () => {
      throw Object.assign(new Error('sharing violation'), { code: 'EBUSY' })
    }
    const unlink = fs.unlinkSync
    const fault =
      operation === 'renameSync'
        ? vi.spyOn(fs, 'renameSync').mockImplementationOnce(busy)
        : vi.spyOn(fs, 'unlinkSync').mockImplementationOnce(unlink).mockImplementationOnce(busy)
    try {
      await expect(cleanupUpgradeBackup(root, due)).rejects.toMatchObject({ code: 'EBUSY' })
      expect(existsSync(snapshot)).toBe(operation === 'renameSync')
    } finally {
      fault.mockRestore()
    }
    await cleanupUpgradeBackup(root, due)
    expect(readdirSync(base)).toEqual(['version'])
  }
)
