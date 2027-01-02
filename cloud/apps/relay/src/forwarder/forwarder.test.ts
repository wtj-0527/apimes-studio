import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { ReportJournal, envelope } from '../accounts/report-journal.js'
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
let beforeReceipt: (() => Promise<void>) | undefined
type SiteBody = { accounts: { user_id: string }[] }
let site: ((path: string, body: SiteBody) => Response | undefined) | undefined

beforeEach(() => {
  vi.useFakeTimers()
  forwarderUp = true
  beforeReceipt = undefined
  site = undefined
  vi.stubGlobal('fetch', async (url: URL, init: RequestInit) => {
    if (url.pathname === '/health') {
      if (!forwarderUp) {
        throw new TypeError('unreachable')
      }
      return Response.json({ ok: true })
    }
    if (String(url).endsWith('/report/batch')) {
      await beforeReceipt?.()
      const batch = envelope.parse(JSON.parse(String(init.body)))
      return Response.json({
        version: 1, generation: batch.generation, sequence: batch.sequence, cell: batch.cell,
        day: '2027-01-02', sha256: createHash('sha256').update(batch.payload).digest('hex')
      })
    }
    const answer = site?.(url.pathname, JSON.parse(String(init.body)))
    if (answer) {
      return answer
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
  dir = mkdtempSync(join(tmpdir(), 'relay-route-')),
  journal?: ReportJournal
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
    {},
    journal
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
  const ask = async (path: string, body: object, key = KEY, current = false) => {
    const text = JSON.stringify(body)
    const response = await forwarding.handle(
      new Request(`${US}/v1/forwarder/${path}`, {
        method: 'POST',
        headers: { ...(current ? { 'x-relay-current': '1' } : {}), authorization: `Bearer ${key}`, 'content-length': String(text.length) },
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
  beforeReceipt = undefined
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

// Asks the way a computer that cannot reach the forwarder does, until it is answered elsewhere.
async function asksUntilHere(
  relay: Awaited<ReturnType<typeof scheduler>>,
  host: ReturnType<typeof computer>,
  everyMs: number,
  limitMs: number
): Promise<number | null> {
  for (let waited = 0; waited <= limitMs; waited += everyMs) {
    if ((await relay.connect(host)).on === 'us') {
      return waited
    }
    for (let ms = 0; ms < everyMs; ms += 3_000) {
      await vi.advanceTimersByTimeAsync(3_000)
      await relay.heartbeat([])
    }
  }
  return null
}
const MINUTE = 60_000
const held = (relay: Awaited<ReturnType<typeof scheduler>>) =>
  relay.forwarding.route!.status().held.map(({ host_id, until, reason }) => ({
    host_id,
    reason,
    minutes: Math.round((Date.parse(until) - Date.now()) / MINUTE)
  }))

it('serves a computer that only the forwarder fails for 2, 5, 15, then 30 minutes', async () => {
  const relay = await scheduler()
  relay.switchTo('all')
  const host = computer(ACCOUNT)
  for (const minutes of [2, 5, 15, 30, 30]) {
    expect(await asksUntilHere(relay, host, 15_000, 3 * MINUTE)).not.toBeNull()
    expect(held(relay)).toEqual([{ host_id: host.relayHostId, reason: 'unreachable', minutes }])
    expect(relay.forwarding.route!.awayFrom(host)).toBe(HK)
    for (let ms = 0; ms < minutes * MINUTE; ms += 30_000) {
      await vi.advanceTimersByTimeAsync(30_000)
      await relay.heartbeat()
    }
  }
  // Applying the same settings again retries at once.
  await asksUntilHere(relay, host, 15_000, 3 * MINUTE)
  relay.switchTo('all')
  expect(held(relay)).toEqual([])
  expect((await relay.connect(host)).on).toBe('hk')
  // Ten steady minutes there make the next failure a first one again.
  for (let ms = 0; ms < 11 * MINUTE; ms += 3_000) {
    await vi.advanceTimersByTimeAsync(3_000)
    await relay.heartbeat([host])
  }
  await asksUntilHere(relay, host, 15_000, 3 * MINUTE)
  expect(held(relay)).toMatchObject([{ minutes: 2 }])
})

it('does not blame the forwarder for a burst of retries or a network that was down itself', async () => {
  const relay = await scheduler()
  relay.switchTo('all')
  const burst = computer(ACCOUNT)
  for (let i = 0; i < 30; i++) {
    expect((await relay.connect(burst)).on).toBe('hk')
    await vi.advanceTimersByTimeAsync(1_000)
    await relay.heartbeat([])
  }
  const offline = computer(OTHER)
  for (let i = 0; i < 8; i++) {
    relay.forwarding.route!.trouble(OTHER)
    expect((await relay.connect(offline)).on).toBe('hk')
    await vi.advanceTimersByTimeAsync(30_000)
    await relay.heartbeat([])
  }
  expect(held(relay)).toEqual([])
  // One that keeps asking is served in the end, whatever its network looks like.
  const stuck = async () => {
    relay.forwarding.route!.trouble(OTHER)
    return (await asksUntilHere(relay, offline, 30_000, 0)) !== null
  }
  let waits = 0
  while (!(await stuck())) {
    expect(++waits).toBeLessThan(6)
  }
})

it('lets a held computer back early once, when it says the forwarder answers again', async () => {
  const relay = await scheduler()
  relay.switchTo('all')
  const route = relay.forwarding.route!
  const host = computer(ACCOUNT)
  await relay.connect(host)
  await vi.advanceTimersByTimeAsync(45_000)
  await relay.heartbeat([])
  route.reported(host, 'blocked')
  expect((await relay.connect(host)).on).toBe('us')
  route.reported(host, 'back')
  expect((await relay.connect(host)).on).toBe('hk')
  await asksUntilHere(relay, host, 15_000, 3 * MINUTE)
  expect(held(relay)).toMatchObject([{ minutes: 5 }])
  route.reported(host, 'back')
  expect((await relay.connect(host)).on).toBe('us')
})

it('counts traffic by the month in Beijing, and stays here after the limit sent everyone back', async () => {
  // Mid-January; the reset day is the 1st until the settings say otherwise.
  vi.setSystemTime(Date.UTC(2027, 0, 15))
  const relay = await scheduler()
  const route = relay.forwarding.route!
  const used = () => route.status().traffic_bytes
  relay.switchTo('all', [], 2_000_000)
  await relay.heartbeat([], 1_500_000)
  expect(used()).toBe(1_500_000)
  // 23:59 on January 31 in Beijing, then a minute past midnight.
  vi.setSystemTime(Date.UTC(2027, 0, 31, 15, 59))
  await relay.heartbeat([], 1_600_000)
  expect(used()).toBe(1_600_000)
  vi.setSystemTime(Date.UTC(2027, 0, 31, 16, 1))
  await relay.heartbeat([], 1_700_000)
  expect(used()).toBe(100_000)
  expect(route.status().traffic_period_start).toBe('2027-01-31T16:00:00.000Z')
  route.applySettings({ revision: 9, mode: 'all', accounts: [], limit_bytes: 1, reset_day: 20 })
  expect(used()).toBe(1_700_000)
  await relay.heartbeat()
  await vi.advanceTimersByTimeAsync(5_000)
  expect(route.status()).toMatchObject({ effective: 'us', fallback: { reason: 'traffic' } })
  vi.setSystemTime(Date.UTC(2027, 1, 20))
  await relay.heartbeat()
  await vi.advanceTimersByTimeAsync(5_000)
  expect(used()).toBe(0)
  expect((await relay.connect(computer(ACCOUNT))).on).toBe('us')
})

const ticketOf = (sub: string) =>
  `e30.${Buffer.from(JSON.stringify({ sub })).toString('base64url')}.signature`

it('has APIMes decide about each link between computers, and refuses when it cannot', async () => {
  const relay = await scheduler()
  relay.switchTo('accounts', [ACCOUNT])
  const consume = (sub: string) => relay.ask('site/desktop-consume', { ticket: ticketOf(sub) })
  const asked: string[] = []
  let verdict = () => Response.json({ serverNow: 1 })
  site = (path) => {
    asked.push(path)
    return path.startsWith('/desktop-') ? verdict() : undefined
  }
  // A forwarder that never said it carries links gets none.
  expect((await consume(ACCOUNT)).status).toBe(503)
  await relay.ask('heartbeat', { controls: [], trafficCounter: 1_000, desktop: true })
  expect(relay.forwarding.route!.status()).toMatchObject({ desktop_url: HK })
  expect((await consume(OTHER)).body).toEqual({ error: 'relay_moved' })
  expect(asked).toEqual([])
  expect(await consume(ACCOUNT)).toEqual({ status: 200, body: { serverNow: 1 } })
  verdict = () => Response.json({ error: 'revoked' }, { status: 410 })
  expect(await consume(ACCOUNT)).toEqual({ status: 410, body: { error: 'revoked' } })
  verdict = () => {
    throw new TypeError('unreachable')
  }
  expect((await consume(ACCOUNT)).status).toBe(503)
  relay.switchTo('us')
  expect((await consume(ACCOUNT)).body).toEqual({ error: 'relay_moved' })
})

it('counts links between computers for their account, also after it was switched back', async () => {
  const relay = await scheduler()
  relay.switchTo('accounts', [ACCOUNT])
  await relay.ask('heartbeat', { controls: [], trafficCounter: 1_000, desktop: true })
  const reported: string[][] = []
  site = (path, body) => {
    if (path === '/report') {
      reported.push(body.accounts.map((row) => row.user_id))
    }
    return path.startsWith('/desktop-') ? Response.json({ serverNow: 1 }) : undefined
  }
  const usage = (user_id: string) => ({ user_id, bytes: 10, phones: 0, hosts: 0 })
  const report = () => relay.ask('site/report', { accounts: [usage(ACCOUNT), usage(OTHER)] })
  await relay.ask('site/desktop-consume', { ticket: ticketOf(ACCOUNT) })
  await report()
  relay.switchTo('us')
  await report()
  expect(reported).toEqual([[ACCOUNT], [ACCOUNT]])
})

function batchJournal(path = ':memory:') {
  const api = { url: 'https://site.test/report', secret: KEY, cell: 'us' }
  const journal = new ReportJournal(path, api, 'admin', { ...api, cell: 'hk' })
  if (path === ':memory:') { onTestFinished(() => journal.close()) }
  return journal
}

function usageBatch(sequence: number, accounts: object[]) {
  return { version: 1, cell: 'hk', generation: 'first', sequence, payload: JSON.stringify({ cell: 'hk', accounts }) }
}

it('retires a silent placement only after a current settled snapshot and repeated absence', async () => {
  const relay = await scheduler(undefined, undefined, batchJournal())
  const host = computer(ACCOUNT)
  relay.switchTo('all')
  await relay.connect(host)
  await relay.heartbeat([host])
  await relay.heartbeat([])
  await vi.advanceTimersByTimeAsync(20_000)
  await relay.heartbeat([])
  const route = relay.forwarding.route!
  expect(route.reportable()).toEqual([host])
  await relay.ask('site/report/batch', usageBatch(1, []))
  expect(route.reportable()).toEqual([host])
  const active = { user_id: ACCOUNT, hosts: 0, phones: 1, bytes: 1, desktops: 0, desktop_bytes: 0 }
  await relay.ask('site/report/batch', usageBatch(2, [active]), KEY, true)
  expect(route.reportable()).toEqual([host])
  await relay.ask('site/report/batch', usageBatch(3, []), KEY, true)
  expect(route.reportable()).toEqual([])
  await vi.advanceTimersByTimeAsync(50_000)
  expect(route.reportable()).toEqual([])
})

it('recovers a desktop-only tail after scheduler restart without admitting phone usage', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'relay-desktop-'))
  const path = join(dir, 'journal.sqlite')
  const initial = batchJournal(path)
  const before = await scheduler(undefined, dir, initial)
  before.switchTo('all')
  await before.ask('heartbeat', { controls: [], trafficCounter: 1_000, desktop: true })
  site = (path) => path === '/desktop-consume' ? Response.json({ serverNow: 1 }) : undefined
  expect((await before.ask('site/desktop-consume', { ticket: ticketOf(ACCOUNT) })).status).toBe(200)
  before.switchTo('us')
  before.forwarding.stop()
  initial.close()
  const next = batchJournal(path)
  const after = await scheduler(before.db, dir, next)
  onTestFinished(() => next.close())
  await vi.advanceTimersByTimeAsync(1_000_000)
  const row = { user_id: ACCOUNT, hosts: 0, phones: 0, bytes: 0, desktops: 0, desktop_bytes: 107 }
  const submit = async (n: number, rows: object[], current = false) =>
    (await after.ask('site/report/batch', usageBatch(n, rows), KEY, current)).status
  expect(await submit(1, [{ ...row, user_id: OTHER }])).toBe(503)
  expect(await submit(1, [{ ...row, bytes: 1 }])).toBe(503)
  expect(await submit(1, [row])).toBe(200)
  expect(await submit(2, [row], true)).toBe(200)
  expect(await submit(3, [row])).toBe(503)
})

it('keeps a same-epoch reconnect verified while a silent snapshot awaits its receipt', async () => {
  const relay = await scheduler(undefined, undefined, batchJournal())
  const host = computer(ACCOUNT)
  relay.switchTo('all')
  const { epoch } = await relay.connect(host)
  for (let second = 0; second <= 18; second += 3) {
    if (second) {
      await vi.advanceTimersByTimeAsync(3000)
    }
    await relay.heartbeat([])
  }
  const arrived = Promise.withResolvers<void>()
  const receipt = Promise.withResolvers<void>()
  beforeReceipt = () => {
    arrived.resolve()
    return receipt.promise
  }
  await vi.advanceTimersByTimeAsync(100)
  const empty = relay.ask('site/report/batch', usageBatch(1, []), KEY, true)
  await arrived.promise
  await vi.advanceTimersByTimeAsync(100)
  const verified = await relay.ask('verify', { ...host, assignmentEpoch: epoch })
  await vi.advanceTimersByTimeAsync(200)
  receipt.resolve()
  expect((await empty).status).toBe(200)
  expect(verified.body.result).toBe(true)
  await vi.advanceTimersByTimeAsync(2600)
  const heartbeat = await relay.heartbeat([host])
  const row = { user_id: ACCOUNT, hosts: 1, phones: 0, bytes: 107, desktops: 0, desktop_bytes: 0 }
  const tail = await relay.ask('site/report/batch', usageBatch(2, [row]), KEY, true)
  expect({ placed: relay.forwarding.route!.isPlaced(host), heartbeat, tail: tail.status }).toMatchObject({
    placed: true, heartbeat: { leave: [] }, tail: 200
  })
})

it('refuses a stale epoch read if settlement retired the host while verification waited', async () => {
  const relay = await scheduler(undefined, undefined, batchJournal())
  const host = computer(ACCOUNT)
  relay.switchTo('all')
  const { epoch } = await relay.connect(host)
  await relay.heartbeat([])
  await vi.advanceTimersByTimeAsync(18_000)
  await relay.heartbeat([])
  const reading = Promise.withResolvers<void>()
  const resume = Promise.withResolvers<void>()
  const query = relay.db.query.bind(relay.db)
  const pending = vi.spyOn(relay.db, 'query').mockImplementationOnce(async (sql, params) => {
    const rows = await query(sql, params)
    reading.resolve()
    await resume.promise
    return rows
  })
  try {
    const verify = relay.ask('verify', { ...host, assignmentEpoch: epoch })
    await reading.promise
    const empty = await relay.ask('site/report/batch', usageBatch(1, []), KEY, true)
    expect(empty.status).toBe(200)
    expect(relay.forwarding.route!.isPlaced(host)).toBe(false)
    resume.resolve()
    expect((await verify).body.result).toBe(false)
  } finally {
    resume.resolve()
    pending.mockRestore()
  }
})
