import { lstat, unlink, readFile, realpath, stat } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import {
  ackFileName,
  acksDir,
  bundleCoordinationDir,
  bundleInfoPlistPath,
  formatBundleIdentity,
  macAppBundleOf,
  decideServeParkHold,
  isProcessAlive,
  parkRecordPath,
  parseServeParkRecord,
  type macCoordinationRoots
} from '../../../shared/remote-runtime/serve-supervisor/serve-bundle-coordination'
import { cleanLegacyCoordination } from './legacy-coordination-cleanup'

export async function readJson(path: string): Promise<unknown> {
  try {
    if (!(await lstat(path)).isFile()) {
      return null
    }
    return JSON.parse(await readFile(path, 'utf8'))
  } catch {
    return null
  }
}

export async function readBundleIdentity(bundle: string): Promise<string> {
  try {
    return formatBundleIdentity(await stat(bundleInfoPlistPath(bundle)))
  } catch {
    return formatBundleIdentity(null)
  }
}

export async function isOwnedCoordinationDir(dir: string): Promise<boolean> {
  const uid = process.getuid?.()
  for (const path of [dirname(dirname(dir)), dirname(dir), dir]) {
    const info = await lstat(path).catch(() => null)
    if (!info?.isDirectory() || info.uid !== uid) {
      return false
    }
  }
  return true
}

export async function clearCompatibilityAttempt(dir: string, id: string) {
  const path = parkRecordPath(dir)
  const raw = await readJson(path)
  const record = parseServeParkRecord(raw)
  if (
    !record ||
    record.attemptId !== id ||
    !raw ||
    typeof raw !== 'object' ||
    !('apimesCompatibilityPark' in raw) ||
    raw.apimesCompatibilityPark !== true ||
    !/^[a-f0-9-]{36}$/.test(id) ||
    !(await isOwnedCoordinationDir(dir))
  ) {
    return
  }
  if ((await lstat(acksDir(dir)).catch(() => null))?.isDirectory()) {
    for (const pid of record.supervisorPids) {
      const ack = join(acksDir(dir), ackFileName(id, pid))
      const value = await readJson(ack)
      if (
        value &&
        typeof value === 'object' &&
        'pid' in value &&
        value.pid === pid &&
        'at' in value &&
        typeof value.at === 'number'
      ) {
        await unlink(ack).catch(() => undefined)
      }
    }
  }
  if (parseServeParkRecord(await readJson(path))?.attemptId === id) {
    await unlink(path)
  }
}

export async function recoverCompatibilityPark(
  executable: string,
  roots: ReturnType<typeof macCoordinationRoots>,
  now = Date.now()
) {
  const app = macAppBundleOf(executable)
  if (!app || !roots.alternate) {
    return
  }
  const bundle = await realpath(app)
  const dir = bundleCoordinationDir(bundle, roots.alternate)
  const record = parseServeParkRecord(await readJson(parkRecordPath(dir)))
  if (
    record &&
    decideServeParkHold(record, {
      now,
      installerAlive: isProcessAlive(record.installerPid),
      bundleNow: await readBundleIdentity(bundle)
    }) === 'release'
  ) {
    await clearCompatibilityAttempt(dir, record.attemptId)
  }
  await cleanLegacyCoordination(executable, roots.alternate, now).catch(() => undefined)
}
