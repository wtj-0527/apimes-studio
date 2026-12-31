/** Cancelled ShipIt requests block later staging (#14732). Clear shared bundle-cache leftovers only under the install lock, with no other live staging owner or running ShipIt. */
import { isDefinitiveAbsence } from '../../../shared/errors/definitive-filesystem-absence'
import { cleanLegacyCoordination } from './legacy-coordination-cleanup'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { mkdir, open, readFile, readdir, rm, lstat, unlink, writeFile } from 'node:fs/promises'
import {
  isProcessAlive,
  macCoordinationRoots
} from '../../../shared/remote-runtime/serve-supervisor/serve-bundle-coordination'
import {
  isShipItRunningForBundleId,
  listProcessCommands
} from '../../../shared/desktop-distribution/macos/shipit-process-listing'
import { LOCAL_BUILD_COMPATIBILITY_CONTRACT } from '../../../shared/remote-runtime/orcad-distribution/local-build-compatibility-contract'
import { recordUpdaterLifecycle } from '../updater-lifecycle-diagnostics'

export type ShipItStagingDeps = {
  bundleId: string
  cacheDir: string
  roots: ReturnType<typeof macCoordinationRoots>
  pid: number
  isProcessAlive: (pid: number) => boolean
  listProcesses: () => Promise<string | null>
}

export type ShipItStagingResult =
  | { kind: 'clean' }
  | { kind: 'recovered'; removed: string[] }
  | {
      kind: 'skipped'
      reason: 'locked' | 'owner-live' | 'installer-running' | 'installer-unknown'
    }

const SHIPIT_STATE_FILE = 'ShipItState.plist'
const STAGED_UPDATE_PATTERN = /^update\.[A-Za-z0-9]+$/

export const shipItInstallLockPath = (coordinationDir: string): string =>
  join(coordinationDir, 'install.lock')
/** One empty file per process that staged (or is about to stage) an update in the shared cache. */
export const shipItStagingOwnersDir = (coordinationDir: string): string =>
  join(coordinationDir, 'shipit-staging-owners')

const isPidName = (name: string): boolean => /^[1-9]\d*$/.test(name)

async function leftoverNames(cacheDir: string): Promise<string[]> {
  const names = await readdir(cacheDir).catch(() => [])
  return names.filter((name) => name === SHIPIT_STATE_FILE || STAGED_UPDATE_PATTERN.test(name))
}

// Leave a newly created lock alone while its writer publishes the PID.
async function installLockState(path: string, deps: ShipItStagingDeps) {
  try {
    const info = await lstat(path)
    if (!info.isFile()) {
      return { busy: true }
    }
    const raw = await readFile(path, 'utf8')
    let pid: unknown
    try {
      pid = JSON.parse(raw)?.pid
    } catch {
      // A crashed writer may leave an empty or truncated file.
    }
    const busy =
      typeof pid === 'number' && Number.isSafeInteger(pid) && pid > 0
        ? deps.isProcessAlive(pid)
        : Date.now() - info.mtimeMs < 60_000
    return { busy, info }
  } catch (error) {
    return { busy: !isDefinitiveAbsence(error) }
  }
}

/** O_EXCL lock; a holder that died is reclaimed once. Returns null while a live holder has it. */
async function acquireInstallLock(deps: ShipItStagingDeps): Promise<(() => Promise<void>) | null> {
  const path = shipItInstallLockPath(join(deps.roots.primary, 'bundle-coordination'))
  await mkdir(join(deps.roots.primary, 'bundle-coordination'), { recursive: true, mode: 0o700 })
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const handle = await open(path, 'wx', 0o600)
      try {
        await handle.writeFile(JSON.stringify({ pid: deps.pid }))
      } finally {
        await handle.close()
      }
      return async () => {
        await unlink(path).catch(() => undefined)
      }
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) {
        throw error
      }
    }
    const { busy, info } = await installLockState(path, deps)
    if (busy) {
      return null
    }
    if (info) {
      const current = await lstat(path).catch(() => null)
      if (
        current?.ino === info.ino &&
        current.dev === info.dev &&
        current.ctimeMs === info.ctimeMs
      ) {
        await unlink(path).catch(() => undefined)
      }
    }
  }
  return null
}

async function registerOwner(deps: ShipItStagingDeps): Promise<void> {
  const dir = shipItStagingOwnersDir(join(deps.roots.primary, 'bundle-coordination'))
  await mkdir(dir, { recursive: true, mode: 0o700 })
  await writeFile(join(dir, String(deps.pid)), '')
}

// Inspect the peer only after claiming our lock, so two writers cannot both start cleanup.
async function peerLocked(deps: ShipItStagingDeps): Promise<boolean> {
  const root = deps.roots.alternate
  if (!root) {
    return false
  }
  const path = shipItInstallLockPath(join(root, 'bundle-coordination'))
  // Unattributed files in the legacy root may belong to another app. Ignore stale locks there.
  return (await installLockState(path, deps)).busy
}

async function otherLiveOwners(deps: ShipItStagingDeps): Promise<boolean> {
  for (const root of [deps.roots.primary, deps.roots.alternate]) {
    if (!root) {
      continue
    }
    const dir = shipItStagingOwnersDir(join(root, 'bundle-coordination'))
    let names: string[]
    try {
      names = await readdir(dir)
    } catch (error) {
      if (isDefinitiveAbsence(error)) {
        continue
      }
      return true
    }
    for (const name of names) {
      const pid = Number(name)
      if (!isPidName(name) || pid === deps.pid) {
        continue
      }
      if (deps.isProcessAlive(pid)) {
        return true
      }
      if (root === deps.roots.primary) {
        await rm(join(dir, name), { force: true })
      }
    }
  }
  return false
}

/** Register this staging owner even when cleanup is skipped, so other Orca processes cannot clear its update. */
export async function prepareShipItStaging(deps: ShipItStagingDeps): Promise<ShipItStagingResult> {
  if ((await leftoverNames(deps.cacheDir)).length === 0) {
    await registerOwner(deps)
    return { kind: 'clean' }
  }
  const release = await acquireInstallLock(deps)
  if (!release) {
    await registerOwner(deps)
    return { kind: 'skipped', reason: 'locked' }
  }
  try {
    const result = await recoverUnderLock(deps)
    await registerOwner(deps)
    return result
  } finally {
    await release()
  }
}

async function recoverUnderLock(deps: ShipItStagingDeps): Promise<ShipItStagingResult> {
  if (await peerLocked(deps)) {
    return { kind: 'skipped', reason: 'locked' }
  }
  if (await otherLiveOwners(deps)) {
    return { kind: 'skipped', reason: 'owner-live' }
  }
  const listing = await deps.listProcesses()
  if (listing === null) {
    return { kind: 'skipped', reason: 'installer-unknown' }
  }
  // All Orca copies share the bundle cache; other apps' ShipIt processes do not block it.
  if (isShipItRunningForBundleId(listing, deps.bundleId)) {
    return { kind: 'skipped', reason: 'installer-running' }
  }
  // An owner may have registered during the process-list read; recheck.
  if (await peerLocked(deps)) {
    return { kind: 'skipped', reason: 'locked' }
  }
  if (await otherLiveOwners(deps)) {
    return { kind: 'skipped', reason: 'owner-live' }
  }
  const removed = (await leftoverNames(deps.cacheDir)).sort()
  for (const name of removed) {
    await rm(join(deps.cacheDir, name), { recursive: true, force: true })
  }
  return { kind: 'recovered', removed }
}

/** Packaged macOS only. Recovery failure leaves staging unchanged and never escapes to the caller. */
export function prepareThisProcessShipItStaging(): Promise<boolean> | null {
  if (process.platform !== 'darwin' || !process.execPath.includes('.app/Contents/MacOS/')) {
    return null
  }
  const home = homedir()
  const bundleId = LOCAL_BUILD_COMPATIBILITY_CONTRACT.appId
  const roots = macCoordinationRoots(home)
  return prepareShipItStaging({
    bundleId,
    cacheDir: join(home, 'Library', 'Caches', `${bundleId}.ShipIt`),
    roots,
    pid: process.pid,
    isProcessAlive,
    listProcesses: listProcessCommands
  }).then(
    async (result) => {
      if (result.kind !== 'skipped') {
        await cleanLegacyCoordination(process.execPath, roots.alternate).catch(() => undefined)
      }
      if (result.kind !== 'clean') {
        recordUpdaterLifecycle('macos_shipit_leftovers', {
          outcome: result.kind,
          detail: result.kind === 'recovered' ? result.removed.join(', ') : result.reason
        })
      }
      return result.kind === 'skipped' && result.reason === 'installer-running'
    },
    (error: unknown) => {
      recordUpdaterLifecycle(
        'macos_shipit_leftovers',
        { outcome: 'failed', detail: error instanceof Error ? error.name : typeof error },
        { level: 'warn', message: 'Could not check leftover macOS update state' }
      )
      return false
    }
  )
}

export function shipItRequestPath(homeDir: string = homedir()): string {
  const cache = `${LOCAL_BUILD_COMPATIBILITY_CONTRACT.appId}.ShipIt`
  return join(homeDir, 'Library', 'Caches', cache, SHIPIT_STATE_FILE)
}
