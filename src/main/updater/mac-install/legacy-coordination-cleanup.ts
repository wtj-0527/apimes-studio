import { lstat, readdir, readFile, realpath, rmdir, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import {
  bundleCoordinationDir,
  isProcessAlive,
  macAppBundleOf,
  parseServeParkRecord,
  parseServeSupervisorRegistration
} from '../../../shared/remote-runtime/serve-supervisor/serve-bundle-coordination'

const GRACE_MS = 60 * 60_000
const ATTEMPT = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/

// Shared ShipIt files need a matching expired installer PID from this exact application bundle.
export async function cleanLegacyCoordination(
  executable: string,
  root: string | null,
  now = Date.now()
): Promise<void> {
  const app = macAppBundleOf(executable)
  if (!root || !app) {
    return
  }
  const coordination = join(root, 'bundle-coordination')
  const bundle = bundleCoordinationDir(await realpath(app), root)
  const supervisors = join(bundle, 'supervisors')
  const acks = join(bundle, 'acks')
  const owners = join(coordination, 'shipit-staging-owners')
  const dirs = [root, coordination, bundle, supervisors, acks, owners]
  const sharedPids: number[] = []
  let installerPid: number | undefined
  const uid = process.getuid?.()
  if (uid === undefined) {
    return
  }
  const files: string[] = []
  const checked = new Map<string, string>()
  const snapshot = async (path: string) => {
    const info = await lstat(path, { bigint: true })
    if (info.uid !== BigInt(uid) || info.isSymbolicLink()) {
      throw new Error('Unexpected coordination entry')
    }
    checked.set(path, [info.dev, info.ino, info.ctimeNs].join(':'))
    return info
  }
  const visit = async (dir: string): Promise<boolean> => {
    if (!(await snapshot(dir)).isDirectory()) {
      return false
    }
    for (const name of await readdir(dir)) {
      const path = join(dir, name)
      if (dirs.includes(path)) {
        if (!(await visit(path))) {
          return false
        }
        continue
      }
      const info = await snapshot(path)
      if (
        !info.isFile() ||
        info.nlink !== 1n ||
        info.size > 65536n ||
        Number(info.mtimeMs) > now - GRACE_MS
      ) {
        return false
      }
      if (dir === owners && info.size === 0n && /^[1-9]\d*$/.test(name)) {
        sharedPids.push(Number(name))
        files.push(path)
        continue
      }
      if (
        dir !== supervisors &&
        dir !== acks &&
        path !== join(bundle, 'park.json') &&
        path !== join(coordination, 'install.lock')
      ) {
        return false
      }
      const data = JSON.parse(await readFile(path, 'utf8'))
      if (dir === supervisors) {
        const reg = parseServeSupervisorRegistration(data)
        if (
          !reg ||
          name !== `${reg.pid}.json` ||
          !(reg.heartbeatAt < now - GRACE_MS) ||
          isProcessAlive(reg.pid) ||
          (reg.childPid !== null && isProcessAlive(reg.childPid))
        ) {
          return false
        }
      } else if (dir === acks) {
        if (
          !ATTEMPT.test(name.split('.')[0]!) ||
          name !== `${name.split('.')[0]}.${data.pid}.json` ||
          !Number.isSafeInteger(data.pid) ||
          data.pid <= 0 ||
          !Number.isFinite(data.at) ||
          data.at >= now - GRACE_MS ||
          isProcessAlive(data.pid)
        ) {
          return false
        }
      } else if (dir === bundle && name === 'park.json') {
        const park = parseServeParkRecord(data)
        if (
          !park ||
          !ATTEMPT.test(park.attemptId) ||
          !(park.parkDeadlineAt < now - GRACE_MS) ||
          (park.commitDeadlineAt ?? 0) >= now - GRACE_MS ||
          isProcessAlive(park.installerPid) ||
          park.supervisorPids.some(isProcessAlive)
        ) {
          return false
        }
        installerPid = park.installerPid
      } else if (
        dir === coordination &&
        Object.keys(data).length === 1 &&
        Number.isSafeInteger(data.pid)
      ) {
        sharedPids.push(data.pid)
      } else {
        return false
      }
      files.push(path)
    }
    return true
  }
  if (
    !(await visit(root)) ||
    !checked.has(bundle) ||
    sharedPids.some((pid) => pid !== installerPid)
  ) {
    return
  }
  for (const [path, id] of checked) {
    await snapshot(path)
    if (checked.get(path) !== id) {
      return
    }
  }
  for (const path of files) {
    await unlink(path)
  }
  for (const path of dirs.toReversed()) {
    if (checked.has(path)) {
      await rmdir(path)
    }
  }
}
