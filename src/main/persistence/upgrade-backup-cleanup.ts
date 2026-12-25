import Database from '../sqlite/sync-database'
import { snapshotReleases, upgradeFiles, upgradeVersion } from './upgrade-backup-version'
import { createHash } from 'node:crypto'
import fs, { lstatSync, readdirSync, readFileSync, rmdirSync } from 'node:fs'
import { join, sep } from 'node:path'
import { checkUpgradeDatabases } from './upgrade-database-checks'
import { isRecord } from './profile-state/documents/profile-state-document-validation'
import { dbName, directory, isSnapshotPath, withUpgradeLock } from './pre-upgrade-backup'

const retention = 30 * 24 * 60 * 60_000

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

async function collect(
  root: string,
  base: string,
  now: number,
  release: string,
  superseded: boolean,
  hasOlder: boolean,
  stage: (name: string) => void
) {
  const { removalPrefix, snapshotName, markerName, skippedName, source } = upgradeFiles(release)
  stage('pending removal')
  const names = readdirSync(base)
  const pending = names.filter((name) => name.startsWith(removalPrefix))
  const published = names.includes(snapshotName)
  if (!published && !pending.length) {
    return false
  }
  requireSafe(pending.length === (published ? 0 : 1))
  const otherPending = names.some((name) => name.startsWith('.pending-') && !pending.includes(name))
  stage('skip marker')
  requireSafe(!lstatSync(join(root, skippedName), { throwIfNoEntry: false }))
  stage('version marker')
  const marker = join(base, markerName)
  const markerStat = regular(marker)
  requireSafe(markerStat.size < 256)
  const versionTime = markerStat.mtimeMs
  const version = readFileSync(marker, 'utf8')
  requireSafe(upgradeVersion.test(version) && upgradeFiles(version).source === source)
  stage('snapshot directory')
  const dir = join(base, pending[0] ?? snapshotName)
  const stat = lstatSync(dir, { bigint: true })
  requireSafe(stat.isDirectory())
  const prefix = `${removalPrefix}${stat.ino}-`
  if (!published && readdirSync(dir).length === 0) {
    requireSafe(
      pending[0]?.startsWith(prefix) && /^[a-f0-9]{64}$/.test(pending[0].slice(prefix.length))
    )
    requireSafe(!otherPending)
    rmdirSync(dir)
    return false
  }
  stage('manifest')
  const manifest = join(dir, 'manifest.json')
  const manifestStat = regular(manifest)
  requireSafe(manifestStat.size <= 16 * 1024 * 1024)
  const manifestTime = manifestStat.mtimeMs
  const raw = readFileSync(manifest, 'utf8')
  const data: unknown = JSON.parse(raw)
  requireSafe(
    isRecord(data) &&
      data.source === source &&
      data.target === version &&
      Array.isArray(data.files) &&
      data.files.length > 0
  )
  stage('manifest paths')
  const files: string[] = data.files.map((value: unknown) => {
    requireSafe(typeof value === 'string' && isSnapshotPath(value.split(sep)))
    return value
  })
  requireSafe(new Set(files).size === files.length)
  stage('timestamps')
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
  if (!superseded && now - since < retention) {
    if (published && hasOlder) {
      stage('replacement tree')
      inspectTree(dir, files, false)
      stage('replacement databases')
      for (const file of files.filter((f) => dbName.test(f))) {
        const db = new Database(join(dir, file), { foreignReadOnly: true, fileMustExist: true })
        try {
          requireSafe(
            db.pragma('page_count', { simple: true }) !== 0 &&
              db.pragma('quick_check', { simple: true }) === 'ok'
          )
        } finally {
          db.close()
        }
      }
      return true
    }
    return false
  }
  stage('pending removal')
  requireSafe(!otherPending)
  stage('removal identity')
  const removing = join(base, `${prefix}${createHash('sha256').update(raw).digest('hex')}`)
  requireSafe(published || removing === dir)
  stage('snapshot tree')
  inspectTree(dir, files, !published)
  stage('live databases')
  await checkUpgradeDatabases(root, files, stage)
  stage('revalidation')
  requireSafe(lstatSync(base).isDirectory() && lstatSync(dir, { bigint: true }).ino === stat.ino)
  requireSafe(regular(manifest).mtimeMs === manifestTime && readFileSync(manifest, 'utf8') === raw)
  requireSafe(regular(marker).mtimeMs === versionTime && readFileSync(marker, 'utf8') === version)
  stage('unpublish')
  // Unpublish atomically. Keep the manifest until every listed file has gone.
  if (published) {
    fs.renameSync(dir, removing)
  }
  stage('removal')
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
  return false
}

export async function cleanupUpgradeBackup(
  root: string,
  now = Date.now(),
  stage: (name: string) => void = () => {}
) {
  stage('backup root')
  const base = join(root, directory)
  requireSafe(lstatSync(root).isDirectory())
  const stat = lstatSync(base, { throwIfNoEntry: false })
  if (!stat) {
    return
  }
  requireSafe(stat.isDirectory())
  stage('backup lock')
  await withUpgradeLock(root, async () => {
    stage('snapshot discovery')
    const names = readdirSync(base)
    const releases = snapshotReleases(names)
    const pending = releases.findIndex((release) =>
      names.some((name) => name.startsWith(upgradeFiles(release).removalPrefix))
    )
    // Resume interrupted removal immediately after validating its replacement.
    if (pending > 1) {
      releases.splice(1, 0, ...releases.splice(pending, 1))
    }
    let replaced = false
    for (const [index, release] of releases.entries()) {
      const kept = await collect(
        root,
        base,
        now,
        release,
        replaced,
        index < releases.length - 1,
        stage
      )
      replaced ||= kept
    }
    stage('release lock')
  })
}
