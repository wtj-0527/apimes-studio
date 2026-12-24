import {
  chmodSync,
  closeSync,
  copyFileSync,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statfsSync,
  writeFileSync
} from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { lock } from '../../shared/filesystem/file-lock'
import { upgradeFiles, upgradeVersion } from './upgrade-backup-version'
import Database from '../sqlite/sync-database'

export const dbName = /\.(?:db|sqlite3?)$/i
const legacy =
  /^(?:apimes-studio-(?:data|profile-index)|agent-session-journal|mobile-notification-dismissals|browser-session-meta)\.jsonl?$/
const roots = new Set([
  'profiles',
  'ai-vault',
  'imessage',
  'agent-hooks',
  'agent-sessions',
  'runtime',
  'chat',
  'agent-session',
  'profile-move-intents'
])
export const directory = 'upgrade-backups'

export async function withUpgradeLock(root: string, run: () => void | Promise<void>) {
  // Synchronous SQLite work can delay heartbeats until the ten-minute worker timeout.
  const path = join(root, directory)
  const existing = lstatSync(`${path}.lock`, { throwIfNoEntry: false })
  if (existing && (!existing.isDirectory() || readdirSync(`${path}.lock`).length)) {
    throw new Error('Invalid backup lock')
  }
  const release = await lock(path, { realpath: false, stale: 15 * 60_000 })
  try {
    await run()
  } finally {
    await release()
  }
}

function complete(marker: string, version: string) {
  const stat = lstatSync(marker, { throwIfNoEntry: false })
  if (!stat) {
    return false
  }
  if (stat.isFile() && stat.nlink === 1 && stat.size < 256) {
    const saved = readFileSync(marker, 'utf8')
    if (upgradeVersion.test(saved) && upgradeFiles(saved).source === upgradeFiles(version).source) {
      return true
    }
  }
  throw new Error('Invalid upgrade version marker')
}

export function isSnapshotPath(parts: string[]) {
  const file = parts.at(-1)!
  return (
    parts.every((part) => part && !/[:/\\\0]/.test(part) && !/[. ]$/.test(part)) &&
    parts
      .slice(0, -1)
      .every(
        (part, i) => roots.has(part) || ['profiles', 'agent-hooks'].includes(parts[i - 1] ?? '')
      ) &&
    (dbName.test(file) || legacy.test(file)) &&
    !file.includes('.backup.')
  )
}

function inventory(root: string) {
  const files: string[] = []
  function scan(dir: string) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isSymbolicLink()) {
        if (
          roots.has(entry.name) ||
          dbName.test(entry.name) ||
          legacy.test(entry.name) ||
          dir === join(root, 'profiles')
        ) {
          throw new Error('Cannot back up linked profile storage')
        }
        continue
      }
      if (entry.isDirectory()) {
        if (
          roots.has(entry.name) ||
          dir === join(root, 'profiles') ||
          dir === join(root, 'agent-hooks')
        ) {
          scan(path)
        }
      } else if (
        entry.isFile() &&
        (dbName.test(entry.name) || legacy.test(entry.name)) &&
        !entry.name.includes('.backup.')
      ) {
        files.push(path)
      }
    }
  }
  scan(root)
  return files.sort()
}

function syncFile(path: string) {
  const fd = openSync(path, 'r+')
  try {
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
}

function copySnapshot(source: string, target: string) {
  const mode = lstatSync(source).mode & 0o777
  mkdirSync(dirname(target), { recursive: true, mode: 0o700 })
  copyFileSync(source, target)
  chmodSync(target, 0o600)
  if (dbName.test(source)) {
    // All source write locks are held. Recover committed WAL frames only on the isolated copy.
    const wal = `${source}-wal`
    if (existsSync(wal)) {
      if (!lstatSync(wal).isFile()) {
        throw new Error('Invalid SQLite WAL')
      }
      copyFileSync(wal, `${target}-wal`)
      chmodSync(`${target}-wal`, 0o600)
    }
    const copy = new Database(target, { fileMustExist: true })
    try {
      if (
        copy.pragma('journal_mode = DELETE', { simple: true }) !== 'delete' ||
        copy.pragma('quick_check', { simple: true }) !== 'ok'
      ) {
        throw new Error('SQLite backup validation failed')
      }
    } finally {
      copy.close()
    }
  }
  syncFile(target)
  chmodSync(target, mode)
}

function snapshot(root: string, base: string, source: string, target: string) {
  const destination = join(base, `from-${source}`)
  const files = inventory(root)
  if (!files.length) {
    return
  }
  const space = statfsSync(base)
  let needed = 0
  for (const file of files) {
    needed += lstatSync(file).size
    if (existsSync(`${file}-wal`)) {
      needed += 2 * lstatSync(`${file}-wal`).size
    }
  }
  if (space.bavail * space.bsize < needed + 16 * 1024 * 1024) {
    throw new Error('Insufficient disk space for upgrade backup')
  }
  const staging = mkdtempSync(join(base, '.pending-'))
  const locks: Database.Database[] = []
  try {
    // Keep a single point in time across databases, including uncheckpointed chat and bot writes.
    for (const file of files.filter((f) => dbName.test(f))) {
      const db = new Database(file, { fileMustExist: true, timeout: 100 })
      locks.push(db)
      db.exec('BEGIN IMMEDIATE')
    }
    for (const file of files) {
      copySnapshot(file, join(staging, relative(root, file)))
    }
    const manifest = join(staging, 'manifest.json')
    writeFileSync(
      manifest,
      JSON.stringify({
        source,
        target,
        completedAt: Date.now(),
        files: files.map((f) => relative(root, f))
      }),
      { mode: 0o600, flush: true }
    )
    renameSync(staging, destination)
  } finally {
    for (const db of locks.toReversed()) {
      db.close()
    }
    rmSync(staging, { recursive: true, force: true })
  }
}

export function backupBeforeUpgrade(root: string, version: string) {
  if (!upgradeVersion.test(version)) {
    return
  }
  const { source, markerName, skippedName, snapshotName, removalPrefix } = upgradeFiles(version)
  const skipped = join(root, skippedName)
  if (version.startsWith('0.0.4') && existsSync(skipped) && lstatSync(skipped).isFile()) {
    return
  }
  const base = join(root, directory)
  mkdirSync(base, { recursive: true, mode: 0o700 })
  if (!lstatSync(base).isDirectory()) {
    throw new Error('Invalid upgrade backup directory')
  }
  chmodSync(base, 0o700)
  const marker = join(base, markerName)
  if (complete(marker, version)) {
    return
  }
  // Never reconstruct authorization to remove an existing snapshot after marker loss.
  if (readdirSync(base).some((name) => name === snapshotName || name.startsWith(removalPrefix))) {
    if (version.startsWith('0.0.5')) {
      throw new Error('Missing backup version, retaining existing data')
    }
    console.warn('[upgrade] Missing backup version, retaining existing data')
    return
  }
  snapshot(root, base, source, version)
  const temp = mkdtempSync(join(base, '.version-'))
  try {
    writeFileSync(join(temp, 'version'), version, { mode: 0o600, flush: true })
    renameSync(join(temp, 'version'), marker)
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}

export async function retryUpgradeBackup(root: string, version: string) {
  if (!upgradeVersion.test(version)) {
    return
  }
  const base = join(root, directory)
  if (
    lstatSync(base, { throwIfNoEntry: false })?.isDirectory() &&
    complete(join(base, upgradeFiles(version).markerName), version)
  ) {
    return
  }
  const deadline = performance.now() + 15000
  for (;;) {
    try {
      await withUpgradeLock(root, () => backupBeforeUpgrade(root, version))
      return
    } catch (error) {
      if (
        !/SQLITE_(BUSY|LOCKED)|database.*(busy|locked)|EBUSY|already being held/i.test(
          String(error)
        ) ||
        performance.now() >= deadline
      ) {
        throw error
      }
      // Release every earlier database before yielding to the old daemon.
      await delay(200)
    }
  }
}
