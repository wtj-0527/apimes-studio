import { recoverCompatibilityPark } from '../mac-install/compatibility-park-recovery'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { setApimesUpstreamTestMode } from '../../../shared/branding/apimes-fork-mode'
import {
  bundleCoordinationDir,
  macCoordinationRoots,
  SERVE_LAUNCHD_LABEL_PREFIX,
  SERVE_SUPERVISOR_HEARTBEAT_STALE_MS
} from '../../../shared/remote-runtime/serve-supervisor/serve-bundle-coordination'
import { openServeBundlePark } from '../../../shared/remote-runtime/serve-supervisor/serve-bundle-park'
import {
  commitServeSupervisorPark,
  commitServeSupervisorParkOnQuit,
  parkServeSupervisorsForInstall,
  releaseServeSupervisorPark
} from './serve-supervisor-install-park'

const now = () => 100000
const deadPid = 2_000_000_000
let home: string
beforeEach(() => {
  setApimesUpstreamTestMode(false)
  home = realpathSync(mkdtempSync(join(tmpdir(), 'mac-park-')))
})
afterEach(async () => {
  await releaseServeSupervisorPark()
  setApimesUpstreamTestMode(true)
  rmSync(home, { recursive: true, force: true })
})

function fixture() {
  const bundle = join(home, 'Studio.app')
  mkdirSync(bundle)
  const executable = join(bundle, 'Contents', 'MacOS', 'Studio')
  const root = join(home, 'Library', 'Application Support')
  const old = bundleCoordinationDir(bundle, join(root, 'orca'))
  const product = bundleCoordinationDir(bundle, join(root, 'apimes-studio'))
  const service = openServeBundlePark({
    executable,
    roots: macCoordinationRoots(home),
    platform: 'darwin',
    label: SERVE_LAUNCHD_LABEL_PREFIX,
    now
  })!
  const deps = {
    roots: macCoordinationRoots(home),
    now,
    listBlockers: async () => []
  }
  const request = (dir: string, attemptId: string, installerPid = process.pid) => {
    mkdirSync(dir, { recursive: true })
    writeFileSync(
      join(dir, 'park.json'),
      JSON.stringify({
        schemaVersion: 1,
        attemptId,
        installerPid,
        phase: 'park',
        createdAt: now(),
        parkDeadlineAt: now() + 60000,
        commitDeadlineAt: null,
        bundleBefore: 'missing',
        supervisorPids: [process.pid]
      })
    )
  }
  const ack = (dir: string, id: string) => join(dir, 'acks', `${id}.${process.pid}.json`)
  return { old, product, executable, service, deps, request, ack }
}

it('answers a legacy installer and holds a concurrent product request with the same ID independently', () => {
  const { old, product, service, request, ack } = fixture()
  request(old, 'same')
  expect(service.holds()).toBe(true)
  const pending = service.pendingPark()!
  request(product, 'same')
  pending.ack()
  expect(existsSync(ack(old, 'same'))).toBe(true)
  expect(existsSync(ack(product, 'same'))).toBe(false)
  service.pendingPark()!.ack()
  expect(existsSync(ack(product, 'same'))).toBe(true)
  expect(service.pendingPark()).toBeNull()
  writeFileSync(join(old, 'park.json'), '{')
  expect(service.holds()).toBe(true)
  writeFileSync(join(product, 'park.json'), '{')
  expect(service.holds()).toBe(false)
})

it('does not acknowledge a replaced attempt or let a crashed installer release the other hold', () => {
  const { old, product, service, request, ack } = fixture()
  request(old, 'one')
  request(product, 'two')
  const pending = service.pendingPark()!
  request(old, 'one', deadPid)
  request(product, 'three')
  pending.ack()
  expect(existsSync(ack(old, 'one'))).toBe(false)
  expect(existsSync(ack(product, 'two'))).toBe(false)
  expect(existsSync(ack(product, 'three'))).toBe(false)
  expect(service.holds()).toBe(true)
  request(product, 'three', deadPid)
  expect(service.holds()).toBe(false)
})

it('commits quit in the legacy directory only while the old service is live', async () => {
  const { old, product, service, executable, deps } = fixture()
  const supervisors = join(old, 'supervisors')
  mkdirSync(supervisors, { recursive: true })
  writeFileSync(
    join(supervisors, `${process.ppid}.json`),
    JSON.stringify({
      protocol: 1,
      pid: process.ppid,
      childPid: 124,
      heartbeatAt: now(),
      label: SERVE_LAUNCHD_LABEL_PREFIX
    })
  )
  await commitServeSupervisorParkOnQuit(executable, deps.roots, now)
  const legacy = join(old, 'park.json')
  expect(JSON.parse(readFileSync(legacy, 'utf8')).phase).toBe('commit')
  expect(existsSync(join(product, 'park.json'))).toBe(false)
  expect(service.holds()).toBe(true)
  await releaseServeSupervisorPark()
  expect(existsSync(legacy)).toBe(false)
  await commitServeSupervisorParkOnQuit(
    executable,
    deps.roots,
    () => now() + SERVE_SUPERVISOR_HEARTBEAT_STALE_MS
  )
  expect(existsSync(legacy)).toBe(false)
  expect(existsSync(join(product, 'park.json'))).toBe(true)
})

it.each(['cancel', 'swap', 'crash'])(
  'binds both generations to one legacy attempt and cleans up on %s',
  async (end) => {
    const { old, product, executable, deps, service, ack } = fixture()
    service.heartbeat(123)
    mkdirSync(join(old, 'supervisors'), { recursive: true })
    writeFileSync(
      join(old, 'supervisors', `${process.ppid}.json`),
      JSON.stringify({
        protocol: 1,
        pid: process.ppid,
        childPid: 124,
        heartbeatAt: now(),
        label: SERVE_LAUNCHD_LABEL_PREFIX
      })
    )
    const path = join(old, 'park.json')
    let id = ''
    const result = await parkServeSupervisorsForInstall(executable, [123, 124], {
      ...deps,
      sleep: async () => {
        if (id) {
          throw new Error('missing stop acknowledgement')
        }
        expect(existsSync(join(product, 'park.json'))).toBe(false)
        id = JSON.parse(readFileSync(path, 'utf8')).attemptId
        expect(service.holds()).toBe(true)
        service.pendingPark()!.ack()
        const legacyAck = join(old, 'acks', `${id}.${process.ppid}.json`)
        writeFileSync(legacyAck, JSON.stringify({ pid: process.ppid, at: now() }))
      }
    })
    expect(result.kind).toBe('parked')
    expect(existsSync(ack(old, id))).toBe(true)
    if (end === 'swap') {
      await commitServeSupervisorPark(deps.listBlockers, now)
      await recoverCompatibilityPark(executable, deps.roots, now())
      expect(service.holds()).toBe(true)
      mkdirSync(join(home, 'Studio.app', 'Contents'))
      writeFileSync(join(home, 'Studio.app', 'Contents', 'Info.plist'), 'updated')
    } else if (end === 'crash') {
      writeFileSync(
        path,
        JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')), installerPid: deadPid })
      )
    } else {
      await releaseServeSupervisorPark()
    }
    await recoverCompatibilityPark(executable, deps.roots, now())
    expect(existsSync(join(old, 'acks', `${id}.${process.ppid}.json`))).toBe(false)
    expect(existsSync(path)).toBe(false)
    expect(existsSync(ack(old, id))).toBe(false)
    expect(existsSync(join(product, 'park.json'))).toBe(false)
  }
)

it('refuses stale registrations and keeps install-on-quit committed after installer exit', async () => {
  const { old, product, service, executable, deps } = fixture()
  service.heartbeat(123)
  const result = await parkServeSupervisorsForInstall(executable, [123], {
    ...deps,
    now: () => now() + SERVE_SUPERVISOR_HEARTBEAT_STALE_MS,
    ackWaitMs: 0
  })
  expect(result).toEqual({ kind: 'refused', reason: 'unregistered', pids: [123] })
  await commitServeSupervisorParkOnQuit(executable, deps.roots, now)
  const path = join(product, 'park.json')
  const record = JSON.parse(readFileSync(path, 'utf8'))
  writeFileSync(path, JSON.stringify({ ...record, installerPid: deadPid }))
  expect(service.holds()).toBe(true)
  expect(existsSync(old)).toBe(false)
})

it('uses only the product directory for heartbeat, manual and quit installs', async () => {
  const { old, product: dir, service, executable, deps } = fixture()
  expect(deps.roots.primary).toBe(join(home, 'Library', 'Application Support', 'apimes-studio'))
  service.heartbeat(123)
  let polled = false
  const result = await parkServeSupervisorsForInstall(executable, [123], {
    ...deps,
    sleep: async () => {
      if (polled) {
        throw new Error('missing acknowledgement')
      }
      polled = true
      expect(service.holds()).toBe(true)
      service.heartbeat(null)
      service.pendingPark()!.ack()
    }
  })
  expect(result.kind).toBe('parked')
  await expect(commitServeSupervisorPark(async () => [123], now)).rejects.toThrow('started again')
  expect(service.holds()).toBe(false)
  expect((await parkServeSupervisorsForInstall(executable, [], deps)).kind).toBe('parked')
  await commitServeSupervisorPark(deps.listBlockers, now)
  expect(service.holds()).toBe(true)
  expect(existsSync(join(dir, 'park.json'))).toBe(true)
  await releaseServeSupervisorPark()
  expect(service.holds()).toBe(false)
  await commitServeSupervisorParkOnQuit(executable, deps.roots, now)
  expect(service.holds()).toBe(true)
  expect(existsSync(old)).toBe(false)
  mkdirSync(join(home, 'Studio.app', 'Contents'))
  writeFileSync(join(home, 'Studio.app', 'Contents', 'Info.plist'), 'new build')
  expect(service.holds()).toBe(false)
})

it('bounds park and commit deadlines in either root even for overflowing JSON numbers', () => {
  const { old, product, service, request } = fixture()
  for (const dir of [old, product]) {
    request(dir, 'bounded')
    const path = join(dir, 'park.json')
    const record = JSON.parse(readFileSync(path, 'utf8'))
    for (const phase of ['park', 'commit']) {
      const write = (remaining: number) => {
        const deadline = now() + remaining
        writeFileSync(
          path,
          JSON.stringify({ ...record, phase, parkDeadlineAt: deadline, commitDeadlineAt: deadline })
        )
      }
      const limit = phase === 'park' ? 180000 : 660000
      write(limit)
      expect(service.holds()).toBe(true)
      write(limit + 1)
      expect(service.holds()).toBe(false)
      writeFileSync(path, readFileSync(path, 'utf8').replaceAll(String(now() + limit + 1), '1e999'))
      expect(service.holds()).toBe(false)
    }
  }
})

it.skipIf(process.platform !== 'darwin')(
  'prunes only expired records of this bundle and leaves a mixed upstream directory untouched',
  async () => {
    const { cleanLegacyCoordination } = await import('../mac-install/legacy-coordination-cleanup')
    const { old, executable, deps, request } = fixture()
    const root = deps.roots.alternate!
    const path = join(old, 'park.json')
    const extra = join(root, 'preferences.json')
    const id = '6b11fb9f-d726-4ad7-8bca-0c6406804440'
    const future = 4102444800000
    request(old, id)
    await cleanLegacyCoordination(executable, root, future)
    expect(existsSync(path)).toBe(true)
    request(old, id, deadPid)
    writeFileSync(
      path,
      JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')), supervisorPids: [] })
    )
    const owners = join(root, 'bundle-coordination', 'shipit-staging-owners')
    mkdirSync(owners)
    writeFileSync(join(owners, String(deadPid)), '')
    writeFileSync(extra, 'user')
    await cleanLegacyCoordination(executable, root, future)
    expect(readFileSync(extra, 'utf8')).toBe('user')
    expect(existsSync(path)).toBe(true)
    rmSync(extra)
    await cleanLegacyCoordination(executable, root, future)
    expect(existsSync(root)).toBe(false)
  }
)
