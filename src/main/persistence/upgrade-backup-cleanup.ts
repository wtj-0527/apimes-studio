import { upgradeFiles, upgradeVersion } from './upgrade-backup-version'
import { createHash } from 'node:crypto'
import fs, { lstatSync, readdirSync, readFileSync, rmdirSync } from 'node:fs'
import { join, sep } from 'node:path'
import { checkUpgradeDatabases } from './upgrade-database-checks'
import { isRecord } from './profile-state/documents/profile-state-document-validation'
import { directory, isSnapshotPath, withUpgradeLock } from './pre-upgrade-backup'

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
  superseded = false
) {
  const { removalPrefix, snapshotName, markerName, skippedName, source } = upgradeFiles(release)
  const names = readdirSync(base)
  const pending = names.filter((name) => name.startsWith(removalPrefix))
  const published = names.includes(snapshotName)
  if (!published && !pending.length) {
    return false
  }
  requireSafe(
    pending.length === (published ? 0 : 1) &&
      !names.some((name) => name.startsWith('.pending-') && !pending.includes(name))
  )
  requireSafe(!lstatSync(join(root, skippedName), { throwIfNoEntry: false }))
  const marker = join(base, markerName)
  const markerStat = regular(marker)
  requireSafe(markerStat.size < 256)
  const versionTime = markerStat.mtimeMs
  const version = readFileSync(marker, 'utf8')
  requireSafe(upgradeVersion.test(version) && upgradeFiles(version).source === source)
  const dir = join(base, pending[0] ?? snapshotName)
  const stat = lstatSync(dir, { bigint: true })
  requireSafe(stat.isDirectory())
  const prefix = `${removalPrefix}${stat.ino}-`
  if (!published && readdirSync(dir).length === 0) {
    requireSafe(
      pending[0]?.startsWith(prefix) && /^[a-f0-9]{64}$/.test(pending[0].slice(prefix.length))
    )
    rmdirSync(dir)
    return false
  }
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
  if (!superseded && now - since < retention) {
    if (published && release === '0.0.5' && names.includes(upgradeFiles('0.0.4').snapshotName)) {
      inspectTree(dir, files, false)
      return true
    }
    return false
  }
  const removing = join(base, `${prefix}${createHash('sha256').update(raw).digest('hex')}`)
  requireSafe(published || removing === dir)
  inspectTree(dir, files, !published)
  await checkUpgradeDatabases(root, files)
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
  return false
}

export async function cleanupUpgradeBackup(root: string, now = Date.now()) {
  const base = join(root, directory)
  requireSafe(lstatSync(root).isDirectory())
  const stat = lstatSync(base, { throwIfNoEntry: false })
  if (!stat) {
    return
  }
  requireSafe(stat.isDirectory())
  await withUpgradeLock(root, async () => {
    const replaced = await collect(root, base, now, '0.0.5')
    await collect(root, base, now, '0.0.4', replaced)
  })
}
