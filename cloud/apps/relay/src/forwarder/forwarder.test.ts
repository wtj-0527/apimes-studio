import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { RelayAssignmentStore } from '../assignment/assignment-store.js'
import { reconcileCellAdmissionAtStartup } from '../cell/admission/cell-admission-startup.js'
import { loadRelayConfig } from '../config.js'
import type { HostSessionRegistry } from '../connections/host-session-registry.js'
import { openInMemoryRelayDatabase, type RelayDatabase } from '../database/database.js'
import { createForwarding } from './forwarding.js'

const US = 'https://us.example.test'
const HK = 'https://hk.example.test'
const KEY = 'forwarder-key-forwarder-key-forwarder-key'
const ACCOUNT = '101'
const OTHER = '202'
let forwarderUp = true

beforeEach(() => {
  vi.useFakeTimers()
  forwarderUp = true
  vi.stubGlobal('fetch', async (url: URL, init: RequestInit) => {
    if (url.pathname === '/health') {
      if (!forwarderUp) {
        throw new TypeError('unreachable')
      }
      return Response.json({ ok: true })
    }
    return Response.json({
      blocked: [ACCOUNT, OTHER],
      relay_route: { accounts: [OTHER] },
      asked: JSON.parse(String(init.body))
    })
  })
  onTestFinished(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })
})

let hosts = 0
const computer = (userId: string) => ({
  userId,
  relayHostId: `host${String(++hosts).padStart(12, '0')}`
})

async function scheduler(
  database?: RelayDatabase,
  dir = mkdtempSync(join(tmpdir(), 'relay-route-'))
) {
  const db = database ?? (await openInMemoryRelayDatabase())
  const config = loadRelayConfig({
    APIMES_STUDIO_RELAY_PUBLIC_URL: US,
    APIMES_STUDIO_RELAY_CELL_URL: US,
    APIMES_STUDIO_RELAY_AUTH_ISSUER: 'https://issuer.test',
    APIMES_STUDIO_RELAY_JWKS_URL: 'https://issuer.test/jwks',
    APIMES_STUDIO_RELAY_ASSIGNMENT_SIGNING_KEY: 'k'.repeat(48),
    APIMES_STUDIO_RELAY_ADMIN_AUDIENCE: `${US}/v1/admin/drain`,
    APIMES_STUDIO_RELAY_DEPLOY_SERVICE_ACCOUNT: 'deploy@example.test',
    APIMES_STUDIO_RELAY_DATA_DIR: dir,
    APIMES_STUDIO_RELAY_REPORT_URL: 'https://site.test/report',
    APIMES_STUDIO_RELAY_REPORT_SECRET: 'site-secret-site-secret-site-secret'
  })
  await reconcileCellAdmissionAtStartup(config, new RelayAssignmentStore(db))
  const forwarding = createForwarding(
    config,
    { side: 'scheduler', url: HK, key: KEY },
    db,
    undefined,
    {}
  )
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the route only reviews sessions, and none is connected here.
  forwarding.start({ reviewSessions: () => 0 } as unknown as HostSessionRegistry)
  onTestFinished(async () => {
    forwarding.stop()
    rmSync(dir, { recursive: true, force: true })
    if (!database) {
      await db.close()
    }
  })
  const ask = async (path: string, body: object, key = KEY) => {
    const text = JSON.stringify(body)
    const response = await forwarding.handle(
      new Request(`${US}/v1/forwarder/${path}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${key}`, 'content-length': String(text.length) },
        body: text
      })
    )
    return { status: response!.status, body: (await response!.json()) as Record<string, unknown> }
  }
  let trafficCounter = 1_000
  const heartbeat = async (controls: object[] = [], traffic = trafficCounter) => {
    trafficCounter = traffic
    return (await ask('heartbeat', { controls, trafficCounter })).body.result
  }
  let revision = 0
  const switchTo = (mode: string, accounts: string[] = [], limit_bytes = 1_000_000) =>
    forwarding.route!.applySettings({ revision: ++revision, mode, accounts, limit_bytes })
  // What `/v1/assign` does when a computer asks where to connect.
  const connect = async (host: ReturnType<typeof computer>) => {
    const { cellUrl, assignmentEpoch } = await forwarding.assignments.assign(
      host,
      undefined,
      undefined,
      undefined,
      { hostRequested: true }
    )
    return { on: cellUrl === HK ? 'hk' : 'us', epoch: assignmentEpoch }
  }
  await vi.advanceTimersByTimeAsync(10)
  await heartbeat()
  return { forwarding, db, dir, ask, heartbeat, switchTo, connect }
}

it('sends an account that appears after the switch to all straight to the forwarder', async () => {
  const relay = await scheduler()
  relay.switchTo('all')
  expect((await relay.connect(computer('new-account'))).on).toBe('hk')
})

it('keeps new accounts here in accounts mode, and takes a listed account’s new computer', async () => {
  const relay = await scheduler()
  relay.switchTo('accounts', [ACCOUNT])
  expect((await relay.connect(computer('new-account'))).on).toBe('us')
  expect((await relay.connect(computer(ACCOUNT))).on).toBe('hk')
  expect((await relay.connect(computer(ACCOUNT))).on).toBe('hk')
})

it.each(['switched back', 'traffic', 'unhealthy'])(
  'serves everyone here again, newcomers too: %s',
  async (why) => {
    const relay = await scheduler()
    relay.switchTo('all')
    const host = computer(ACCOUNT)
    const there = await relay.connect(host)
    if (why === 'switched back') {
      relay.switchTo('us')
    } else if (why === 'traffic') {
      await relay.heartbeat([host], 2_000_000)
    } else {
      forwarderUp = false
    }
    await vi.advanceTimersByTimeAsync(60_000)
    forwarderUp = true
    await vi.advanceTimersByTimeAsync(20_000)
    await relay.heartbeat([host])
    const back = await relay.connect(host)
    expect(back.on).toBe('us')
    // Clients move only to a newer epoch; an equal one would strand them on the forwarder.
    expect(back.epoch).toBeGreaterThan(there.epoch)
    expect((await relay.connect(computer('new-account'))).on).toBe('us')
  }
)

it('goes on as switched after a restart', async () => {
  const before = await scheduler()
  before.switchTo('all')
  const host = computer(ACCOUNT)
  const placed = await before.connect(host)
  before.forwarding.stop()
  const after = await scheduler(before.db, before.dir)
  await after.heartbeat([host])
  expect(await after.connect(host)).toEqual(placed)
  expect((await after.connect(computer('new-account'))).on).toBe('hk')
})

it('answers newer than the forwarder even when the route file is gone', async () => {
  const before = await scheduler()
  before.switchTo('all')
  const host = computer(ACCOUNT)
  const placed = await before.connect(host)
  const after = await scheduler(before.db)
  const back = await after.connect(host)
  expect(back.on).toBe('us')
  expect(back.epoch).toBeGreaterThan(placed.epoch)
})

it('answers newer than itself after it ran without the forwarder for a while', async () => {
  const before = await scheduler()
  before.switchTo('all')
  const host = computer(ACCOUNT)
  await before.connect(host)
  before.forwarding.stop()
  // An older relay, or one without the settings, serves the row as it is.
  const alone = (await new RelayAssignmentStore(before.db).resolve(host))!
  const after = await scheduler(before.db, before.dir)
  const back = await after.connect(host)
  expect(back.on).toBe('hk')
  expect(back.epoch).toBeGreaterThan(alone.assignmentEpoch)
})

it('gives one computer asking twice at once a single answer', async () => {
  const relay = await scheduler()
  relay.switchTo('all')
  const host = computer(ACCOUNT)
  const [first, second] = await Promise.all([relay.connect(host), relay.connect(host)])
  expect(second).toEqual(first)
  expect((await relay.ask('verify', { ...host, assignmentEpoch: first.epoch })).body.result).toBe(
    true
  )
})

it('keeps an automatic return when older settings arrive', async () => {
  const relay = await scheduler()
  relay.switchTo('accounts', [OTHER])
  relay.switchTo('all')
  await relay.heartbeat([], 2_000_000)
  await vi.advanceTimersByTimeAsync(5_000)
  relay.forwarding.route!.applySettings({
    revision: 1,
    mode: 'all',
    accounts: [],
    limit_bytes: 9_000_000
  })
  expect(relay.forwarding.route!.status()).toMatchObject({ revision: 2, effective: 'us' })
  expect((await relay.connect(computer(ACCOUNT))).on).toBe('us')
})

it('counts the last usage of computers that left, once, even across a restart here', async () => {
  const before = await scheduler()
  before.switchTo('all')
  const host = computer(ACCOUNT)
  await before.connect(host)
  before.switchTo('us')
  await vi.advanceTimersByTimeAsync(5_000)
  before.forwarding.stop()

  const relay = await scheduler(before.db, before.dir)
  const report = async (number: number, confirmed: number, bytes: number) =>
    (
      await relay.ask('site/report', {
        accounts: [{ user_id: ACCOUNT, hosts: 0, phones: 0, bytes }],
        batch: { run: 'run', number, confirmed }
      })
    ).body.asked
  expect(await report(1, 0, 500)).toMatchObject({ accounts: [{ user_id: ACCOUNT, bytes: 500 }] })
  // The answer got lost: the next report holds those bytes again, and 40 new ones.
  await vi.advanceTimersByTimeAsync(20_000)
  expect(await report(2, 0, 540)).toMatchObject({ accounts: [{ user_id: ACCOUNT, bytes: 40 }] })
  // Settled, and this relay no longer passes on anything about the account.
  expect(await report(3, 2, 7)).toMatchObject({ accounts: [] })
})

it('lets the forwarder act only with its key, and only for computers assigned to it', async () => {
  const relay = await scheduler()
  relay.switchTo('accounts', [ACCOUNT])
  const mine = computer(ACCOUNT)
  const other = computer(OTHER)
  await relay.connect(mine)
  const { epoch } = await relay.connect(other)
  const invite = { ...mine, relayDeviceId: 'phone' }
  expect((await relay.ask('createInvite', invite)).status).toBe(200)
  expect((await relay.ask('createInvite', invite, `${KEY}x`)).status).toBe(404)
  for (const op of ['createInvite', 'revoke', 'isShareDevice', 'declareShareDevice']) {
    expect((await relay.ask(op, { ...other, relayDeviceId: 'phone' })).status).toBe(409)
  }
  expect((await relay.ask('verify', { ...other, assignmentEpoch: epoch })).body.result).toBe(false)
  const report = await relay.ask('site/report', {
    cell: 'combined',
    accounts: [{ user_id: ACCOUNT }, { user_id: OTHER }]
  })
  expect(report.body).toMatchObject({
    blocked: [ACCOUNT],
    asked: { cell: 'hk', accounts: [{ user_id: ACCOUNT }] }
  })
  expect(report.body).not.toHaveProperty('relay_route')
})
