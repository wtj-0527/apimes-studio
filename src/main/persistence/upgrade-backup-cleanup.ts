import { createHash } from 'node:crypto'
import fs, { lstatSync, readdirSync, readFileSync, rmdirSync } from 'node:fs'
import { basename, join, sep } from 'node:path'
import { AGENT_IDENTITY_SCHEMA_VERSION } from '../agent-hooks/identity/agent-provider-key'
import { BOT_ITEMS_MIGRATIONS } from '../bots/bot-items-schema'
import {
  JOURNAL_DB_SCHEMA_VERSION,
  JOURNAL_DB_OLDEST_RELEASED_VERSION
} from '../native-chat/agent-session-journal/database/journal-database-schema'
import { JOURNAL_DOMAIN_SCHEMA_VERSION } from '../native-chat/agent-session-journal/database/journal-domain-migrations'
import { SCHEMA_VERSION } from '../runtime/orchestration/db/contract-constants'
import Database from '../sqlite/sync-database'
import { PROFILE_STATE_DATABASE_SCHEMA_VERSION } from './profile-state/database/profile-state-database-schema'
import { isRecord } from './profile-state/documents/profile-state-document-validation'
import {
  dbName,
  directory,
  isSnapshotPath,
  removalPrefix,
  snapshotName,
  upgradeVersion,
  withUpgradeLock
} from './pre-upgrade-backup'

const retention = 30 * 24 * 60 * 60_000
const versions = new Map([
  ['profile-state.db', PROFILE_STATE_DATABASE_SCHEMA_VERSION],
  ['agent-identities.db', AGENT_IDENTITY_SCHEMA_VERSION],
  ['orchestration.db', SCHEMA_VERSION],
  ['agent-session-domain.db', JOURNAL_DOMAIN_SCHEMA_VERSION],
  ['agent-session-journal.db', JOURNAL_DB_SCHEMA_VERSION],
  ['bot-items.sqlite', BOT_ITEMS_MIGRATIONS.length]
])

function requireSafe(condition: unknown): asserts condition {
  if (!condition) {
    throw new Error('Upgrade backup verification failed')
  }
}

function regular(path: string) {
  const stat = lstatSync(path)
  requireSafe(stat.isFile() && stat.nlink === 1)
  return stat
}

function checkDatabase(root: string, file: string) {
  const parts = file.split(sep)
  let parent = root
  for (const part of parts.slice(0, -1)) {
    parent = join(parent, part)
    requireSafe(lstatSync(parent).isDirectory())
  }
  const path = join(root, file)
  requireSafe(regular(path).size > 0)
  for (const suffix of ['-wal', '-shm', '-journal']) {
    const stat = lstatSync(path + suffix, { throwIfNoEntry: false })
    requireSafe(!stat || (stat.isFile() && stat.nlink === 1))
  }
  const db = new Database(path, { fileMustExist: true, timeout: 0 })
  try {
    // Probe writer contention without holding a write lock during the full scan.
    db.exec('BEGIN IMMEDIATE; ROLLBACK; BEGIN')
    const version = db.pragma('user_version', { simple: true })
    const name = basename(file)
    // The legacy journal can remain a read-only import source at its released version.
    requireSafe(
      version === (versions.get(name) ?? 0) ||
        (name === 'agent-session-journal.db' && version === JOURNAL_DB_OLDEST_RELEASED_VERSION)
    )
    requireSafe(
      db.pragma('page_count', { simple: true }) !== 0 &&
        db.pragma('integrity_check', { simple: true }) === 'ok'
    )
  } finally {
    db.close()
  }
}

function inspectTree(dir: string, files: string[], partial: boolean) {
  const expected = new Set([...files, 'manifest.json'])
  const folders = new Set<string>()
  for (const file of files) {
    const parts = file.split(sep)
    for (let i = 1; i < parts.length; i++) {
      folders.add(parts.slice(0, i).join(sep))
    }
  }
  const entries: string[] = []
  const dirs: string[] = []
  function visit(relative: string) {
    for (const name of readdirSync(join(dir, relative))) {
      const key = join(relative, name)
      const path = join(dir, key)
      if (folders.has(key)) {
        requireSafe(lstatSync(path).isDirectory())
        visit(key)
        dirs.push(key)
      } else {
        requireSafe(expected.delete(key))
        regular(path)
        if (key !== 'manifest.json') {
          entries.push(key)
        }
      }
    }
  }
  visit('')
  requireSafe(partial || expected.size === 0)
  return { entries, dirs }
}

function collect(root: string, base: string, now: number) {
  const names = readdirSync(base)
  const pending = names.filter((name) => name.startsWith(removalPrefix))
  const published = names.includes(snapshotName)
  if (!published && !pending.length) {
    return
  }
  requireSafe(
    pending.length === (published ? 0 : 1) &&
      !names.some((name) => name.startsWith('.pending-') && !pending.includes(name))
  )
  requireSafe(!lstatSync(join(root, 'upgrade-0.0.4-skipped'), { throwIfNoEntry: false }))
  const marker = join(base, 'version')
  const markerStat = regular(marker)
  requireSafe(markerStat.size < 256)
  const versionTime = markerStat.mtimeMs
  const version = readFileSync(marker, 'utf8')
  requireSafe(upgradeVersion.test(version))
  const dir = join(base, pending[0] ?? snapshotName)
  const stat = lstatSync(dir, { bigint: true })
  requireSafe(stat.isDirectory())
  const prefix = `${removalPrefix}${stat.ino}-`
  if (!published && readdirSync(dir).length === 0) {
    requireSafe(
      pending[0]?.startsWith(prefix) && /^[a-f0-9]{64}$/.test(pending[0].slice(prefix.length))
    )
    rmdirSync(dir)
    return
  }
  const manifest = join(dir, 'manifest.json')
  const manifestStat = regular(manifest)
  requireSafe(manifestStat.size <= 16 * 1024 * 1024)
  const manifestTime = manifestStat.mtimeMs
  const raw = readFileSync(manifest, 'utf8')
  const data: unknown = JSON.parse(raw)
  requireSafe(
    isRecord(data) &&
      data.source === 'pre-0.0.4' &&
      data.target === version &&
      Array.isArray(data.files) &&
      data.files.length > 0
  )
  const files: string[] = data.files.map((value: unknown) => {
    requireSafe(typeof value === 'string' && isSnapshotPath(value.split(sep)))
    return value
  })
  requireSafe(new Set(files).size === files.length)
  const completed = 'completedAt' in data ? data.completedAt : Math.ceil(manifestTime)
  requireSafe(
    typeof completed === 'number' &&
      Number.isSafeInteger(completed) &&
      completed > 0 &&
      manifestTime > 0 &&
      versionTime > 0
  )
  const since = Math.max(completed, manifestTime, versionTime)
  requireSafe(Number.isSafeInteger(now) && since <= now)
  if (now - since < retention) {
    return
  }
  const removing = join(base, `${prefix}${createHash('sha256').update(raw).digest('hex')}`)
  requireSafe(published || removing === dir)
  inspectTree(dir, files, !published)
  for (const file of files.filter((file) => dbName.test(file))) {
    checkDatabase(root, file)
  }
  requireSafe(lstatSync(base).isDirectory() && lstatSync(dir, { bigint: true }).ino === stat.ino)
  requireSafe(regular(manifest).mtimeMs === manifestTime && readFileSync(manifest, 'utf8') === raw)
  requireSafe(regular(marker).mtimeMs === versionTime && readFileSync(marker, 'utf8') === version)
  // Unpublish atomically. Keep the manifest until every listed file has gone.
  if (published) {
    fs.renameSync(dir, removing)
  }
  const moved = lstatSync(removing, { bigint: true })
  requireSafe(moved.isDirectory() && moved.ino === stat.ino)
  const { entries, dirs } = inspectTree(removing, files, !published)
  for (const file of entries) {
    fs.unlinkSync(join(removing, file))
  }
  for (const folder of dirs) {
    rmdirSync(join(removing, folder))
  }
  fs.unlinkSync(join(removing, 'manifest.json'))
  rmdirSync(removing)
}

export async function cleanupUpgradeBackup(root: string, now = Date.now()) {
  const base = join(root, directory)
  requireSafe(lstatSync(root).isDirectory())
  const stat = lstatSync(base, { throwIfNoEntry: false })
  if (!stat) {
    return
  }
  requireSafe(stat.isDirectory())
  await withUpgradeLock(root, () => collect(root, base, now))
}
