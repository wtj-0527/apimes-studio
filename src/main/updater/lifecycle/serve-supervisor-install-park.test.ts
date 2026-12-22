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
  macCoordinationRoot,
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
    homeDir: home,
    platform: 'darwin',
    label: SERVE_LAUNCHD_LABEL_PREFIX,
    now
  })!
  const deps = { macUserDataRoot: macCoordinationRoot(home), now, listBlockers: async () => [] }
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

it.each(['legacy', 'current'])(
  'parks a %s service using only the legacy heartbeat and install record',
  async (version) => {
    const { old, product, service, executable, deps, ack } = fixture()
    const child = 123
    if (version === 'legacy') {
      mkdirSync(join(old, 'supervisors'), { recursive: true })
      writeFileSync(
        join(old, 'supervisors', `${process.pid}.json`),
        JSON.stringify({
          protocol: 1,
          pid: process.pid,
          childPid: child,
          heartbeatAt: now(),
          label: SERVE_LAUNCHD_LABEL_PREFIX
        })
      )
    } else {
      service.heartbeat(child)
    }
    let polls = 0
    const result = await parkServeSupervisorsForInstall(executable, [child], {
      ...deps,
      sleep: async () => {
        if (++polls > 1) {
          throw new Error('missing legacy acknowledgement')
        }
        const record = JSON.parse(readFileSync(join(old, 'park.json'), 'utf8'))
        expect(record.supervisorPids).toEqual([process.pid])
        if (version === 'legacy') {
          mkdirSync(join(old, 'acks'), { recursive: true })
          writeFileSync(ack(old, record.attemptId), '{}')
        } else {
          service.pendingPark()!.ack()
        }
      }
    })
    expect(result.kind).toBe('parked')
    await expect(commitServeSupervisorPark(async () => [child], now)).rejects.toThrow(
      'started again'
    )
    expect(service.holds()).toBe(false)
    expect(existsSync(product)).toBe(false)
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
  await commitServeSupervisorParkOnQuit(executable, deps.macUserDataRoot, now)
  const path = join(old, 'park.json')
  const record = JSON.parse(readFileSync(path, 'utf8'))
  writeFileSync(path, JSON.stringify({ ...record, installerPid: deadPid }))
  expect(service.holds()).toBe(true)
  expect(existsSync(product)).toBe(false)
})
