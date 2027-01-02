import { computer, HK, KEY, scheduler } from './scheduler.test-support.js'
import { RelayRouteFile } from './relay-route-state.js'
import { RELAY_PHONE_AUTH_HEADER } from '@apimes-cloud/relay-contract/control-messages'
import { createHash } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { ReportJournal, envelope } from '../accounts/report-journal.js'
import { RelayAssignmentStore } from '../assignment/assignment-store.js'
import { hopHeaders } from './forwarder-protocol.js'
import { readForwardingConfig } from './forwarding-config.js'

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

const reviewOf = (relay: Awaited<ReturnType<typeof scheduler>>) =>
  relay.forwarding.route!.status().review?.rows.map(({ user_id, reason, bytes, desktop_bytes }) => [
    user_id, reason, bytes, desktop_bytes
  ])

it('charges nobody this relay never sent there, and keeps what was claimed on record once', async () => {
  const relay = await scheduler()
  relay.switchTo('all')
  await relay.ask('heartbeat', { controls: [], trafficCounter: 1_000, desktop: true })
  await relay.connect(computer(ACCOUNT))
  const rows = [
    { user_id: ACCOUNT, bytes: 5 },
    { user_id: OTHER, bytes: 9e18, desktop_bytes: 7, hosts: 1 }
  ]
  const report = (number: number, confirmed: number) =>
    relay.ask('site/report', { accounts: rows, batch: { run: 'run', number, confirmed } })
  site = () => Response.json({ policy: { blocked: [ACCOUNT, OTHER] } }, { status: 503 })
  // Not written down: the forwarder keeps the bytes, and still learns whom to refuse.
  expect(await report(1, 0)).toMatchObject({ status: 502, body: { policy: { blocked: [ACCOUNT] } } })
  expect(reviewOf(relay)).toBeUndefined()
  site = undefined
  expect((await report(2, 0)).body.asked).toMatchObject({ accounts: [{ user_id: ACCOUNT, bytes: 5 }] })
  // The answer got lost, so the same bytes come again.
  expect((await report(3, 0)).body.asked).toMatchObject({ accounts: [{ user_id: ACCOUNT, bytes: 0 }] })
  expect(reviewOf(relay)).toEqual([[OTHER, 'unticketed', Number.MAX_SAFE_INTEGER, 7]])
  const { source, change } = relay.forwarding.route!.status().review!
  relay.forwarding.route!.reviewed({ source: 'another', change })
  expect(reviewOf(relay)).toHaveLength(1)
  relay.forwarding.route!.reviewed({ source, change })
  expect(reviewOf(relay)).toBeUndefined()
})

const HASH = 'h'.repeat(43)
async function installThere(relay: Awaited<ReturnType<typeof scheduler>>, host: object, hash: string) {
  const device = { ...host, relayDeviceId: 'phone', owningControlGeneration: 1 }
  await relay.ask('recordDirect', { ...device, directAuthId: hash, deadline: Date.now() + 20_000 })
  return await relay.ask('install', {
    ...device, reqId: hash, newResumeTokenHash: hash,
    authorization: { mode: 'authenticated-direct', directAuthId: hash }
  })
}

it('ends every pairing the forwarder installed, and none of another or unknown origin', async () => {
  const relay = await scheduler()
  relay.switchTo('all')
  const [theirs, here, unknown] = [computer(ACCOUNT), computer(ACCOUNT), computer(OTHER)]
  await relay.connect(theirs)
  await relay.connect(unknown)
  expect((await installThere(relay, theirs, `a${HASH}`)).status).toBe(200)
  expect((await installThere(relay, unknown, `b${HASH}`)).status).toBe(200)
  await relay.db.query('UPDATE relay_devices SET current_hash = ? WHERE current_hash = ?', [`a${HASH}`, `b${HASH}`])
  // As an older relay left it.
  await relay.db.query(`DELETE FROM relay_credential_origins WHERE token_hash = ?`, [`b${HASH}`])
  const { store } = relay.forwarding
  const own = { ...here, relayDeviceId: 'phone', owningControlGeneration: 1 }
  await store.recordDirectAuthorization({ ...own, directAuthId: 'own', deadline: Date.now() + 20_000 })
  await store.installCredential({
    ...own, reqId: 'own', newResumeTokenHash: `c${HASH}`,
    authorization: { mode: 'authenticated-direct', directAuthId: 'own' }
  })
  await relay.ask('createInvite', { ...theirs, relayDeviceId: 'next' })
  await relay.db.query(`CREATE TRIGGER fail_cleanup BEFORE UPDATE ON relay_invites
    BEGIN SELECT RAISE(ABORT, 'cleanup unavailable'); END`)
  await expect(store.revokeInstalledBy('hk')).rejects.toThrow()
  await relay.db.query('DROP TRIGGER fail_cleanup')
  relay.connected.add(theirs).add(here).add(unknown)
  relay.switchTo('us', [], 0, { disabled: true, revoke_installed: true })
  await vi.advanceTimersByTimeAsync(4_000)
  expect(relay.forwarding.route!.status()).toMatchObject({
    disabled: true, revoked: { devices: 1, invites: 1 }
  })
  expect([...relay.connected]).toEqual([here, unknown])
  const left = await relay.db.query(
    `SELECT current_hash FROM relay_devices WHERE revoked_at IS NULL ORDER BY current_hash`
  )
  expect(left.map((row) => row.current_hash)).toEqual([`a${HASH}`, `c${HASH}`])
  expect((await installThere(relay, theirs, `d${HASH}`)).status).toBe(503)
})

it('holds what the forwarder writes to a rate, and to an expiry this relay sets', async () => {
  const relay = await scheduler()
  relay.switchTo('all')
  const host = computer(ACCOUNT)
  await relay.connect(host)
  const direct = async (n: number) =>
    (await relay.ask('recordDirect', {
      ...host, relayDeviceId: 'phone', owningControlGeneration: 1, directAuthId: `auth-${n}`,
      deadline: Number.MAX_SAFE_INTEGER
    })).status
  const answers: number[] = []
  for (let i = 0; i < 300; i++) {
    answers.push(await direct(i))
  }
  expect(answers.filter((status) => status === 200)).toHaveLength(120)
  expect(answers.at(-1)).toBe(409)
  const [row] = await relay.db.query(
    `SELECT COUNT(*) AS n, MAX(deadline) AS latest FROM relay_direct_authorizations`
  )
  expect(Number(row!.latest)).toBeLessThanOrEqual(Date.now() + 60_000)
  await vi.advanceTimersByTimeAsync(3_000)
  expect(await direct(1_000)).toBe(200)
  // Other computers are not held back by this one.
  const next = computer(OTHER)
  await relay.connect(next)
  expect((await installThere(relay, next, `e${HASH}`)).status).toBe(200)
})

it('takes only as much traffic as the forwarder’s machine can move, and recovers from a wild claim', async () => {
  const relay = await scheduler()
  const route = relay.forwarding.route!
  relay.switchTo('all', [], 1e15)
  await vi.advanceTimersByTimeAsync(3_000)
  await relay.heartbeat([], Number.MAX_SAFE_INTEGER)
  await vi.advanceTimersByTimeAsync(3_000)
  await relay.heartbeat([], 5_000)
  expect(route.status()).toMatchObject({ effective: 'all' })
  expect(route.status().traffic_bytes).toBeLessThan(2e9)
  expect(route.status().traffic_ignored_bytes).toBeGreaterThan(9e15)
  // A new machine starts the count over, whatever it moved before.
  relay.switchTo('all', [], 1e15, { traffic_epoch: 1 })
  await relay.heartbeat([], 700_000_000)
  await vi.advanceTimersByTimeAsync(3_000)
  await relay.heartbeat([], 700_000_100)
  relay.switchTo('us', [], 1e15, { disabled: true, traffic_epoch: 1 })
  relay.switchTo('us', [], 1e15)
  expect(route.status()).toMatchObject({ traffic_bytes: 100, disabled: true, traffic_epoch: 1 })
  expect(route.status()).not.toHaveProperty('traffic_ignored_bytes')
})

it('stops waiting for a disabled forwarder, and keeps what it owed on record', async () => {
  const journal = batchJournal()
  const relay = await scheduler(undefined, undefined, journal)
  const host = computer(ACCOUNT)
  relay.switchTo('all')
  await relay.ask('heartbeat', { controls: [host], trafficCounter: 1_000, desktop: true })
  await relay.connect(host)
  site = (path) => path === '/desktop-consume' ? Response.json({ serverNow: 1 }) : undefined
  await relay.ask('site/desktop-consume', { ticket: ticketOf(OTHER) })
  const row = { user_id: ACCOUNT, hosts: 1, phones: 0, bytes: 107, desktops: 0, desktop_bytes: 0 }
  beforeReceipt = async () => { throw new TypeError('unreachable') }
  expect((await relay.ask('site/report/batch', usageBatch(1, [row]))).status).toBe(503)
  const route = relay.forwarding.route!
  expect([journal.status().pendingPeer, route.reportable().length]).toEqual([true, 1])
  relay.switchTo('us', [], 0, { disabled: true })
  expect([journal.status().pendingPeer, route.reportable().length]).toEqual([false, 0])
  beforeReceipt = undefined
  // It sends the batch again and again; the record does not grow.
  for (let i = 0; i < 3; i++) {
    expect((await relay.ask('site/report/batch', usageBatch(1, [row]), KEY, true)).status).toBe(503)
  }
  await relay.ask('site/report', { accounts: [{ user_id: ACCOUNT, bytes: 3 }] })
  expect(reviewOf(relay)).toEqual(expect.arrayContaining([
    [ACCOUNT, 'unsettled', 0, 0], [OTHER, 'unsettled', 0, 0], [ACCOUNT, 'unconfirmed', 107, 0],
    [ACCOUNT, 'held', 107, 0], [ACCOUNT, 'disabled', 3, 0]
  ]))
  expect((await relay.heartbeat([host]))).toMatchObject({ leave: [host] })
  expect((await relay.ask('admit', { relayHostId: host.relayHostId, credential: 'x' })).status).toBe(503)
  // Enabled again, another machine with its own journal takes over.
  relay.switchTo('all', [], 1_000_000, { disabled: false, traffic_epoch: 1 })
  await relay.heartbeat()
  await relay.connect(host)
  const batch = { ...usageBatch(1, [row]), generation: 'second' }
  expect((await relay.ask('site/report/batch', batch)).status).toBe(200)
  const stale = { ...usageBatch(1, [row]), generation: 'third' }
  expect((await relay.ask('site/report/batch', stale)).status).toBe(503)
})

it('takes the key being replaced until its time is up, and answers carried phones with it', async () => {
  const OLD = 'old-key-old-key-old-key-old-key-old-key'
  const relay = await scheduler(undefined, undefined, undefined, {
    key: OLD, until: Date.now() + 60_000
  })
  const beat = async (key: string) =>
    (await relay.ask('heartbeat', { controls: [], trafficCounter: 1_000 }, key)).status
  const carried = (key: string) => relay.forwarding.sourceOf(hopHeaders(key, '192.0.2.1'))
  expect([await beat(OLD), await beat(KEY)]).toEqual([200, 200])
  expect([carried(OLD), carried(KEY)]).toEqual(['hop:192.0.2.1', 'hop:192.0.2.1'])
  await vi.advanceTimersByTimeAsync(61_000)
  expect([await beat(OLD), await beat(KEY)]).toEqual([404, 200])
  expect(carried(OLD)).toBeUndefined()
})

it('rejects excessive key overlap and ignores unusable old keys', () => {
  const read = (key: string, until?: string) => {
    const setup = readForwardingConfig({
      APIMES_STUDIO_RELAY_FORWARDER_URL: HK,
      APIMES_STUDIO_RELAY_FORWARDER_KEY: KEY,
      APIMES_STUDIO_RELAY_FORWARDER_PREVIOUS_KEY: key,
      APIMES_STUDIO_RELAY_FORWARDER_PREVIOUS_KEY_UNTIL: until
    })
    if (setup?.side !== 'scheduler') {
      throw new Error('not started')
    }
    return setup.previous
  }
  const old = 'o'.repeat(40)
  const in30Days = new Date(Date.now() + 30 * 24 * 60 * MINUTE).toISOString()
  expect(() => read(old, in30Days)).toThrow('seven days')
  expect([read(old), read(old, 'soon'), read(old, '2020-01-01T00:00:00Z'), read('short', in30Days), read(KEY, in30Days)])
    .toEqual([undefined, undefined, undefined, undefined, undefined])
})

it('gives carried phones a share of the places, whatever addresses are named for them', async () => {
  const { forwarding } = await scheduler()
  const enter = (n: number) =>
    forwarding.enterHop({ ...hopHeaders(KEY, `192.0.2.${n}`), [RELAY_PHONE_AUTH_HEADER]: 'Bearer x' })
  const places = Array.from({ length: 40 }, (_, n) => enter(n))
  expect(places.filter(Boolean)).toHaveLength(15)
  places[0]!.leave()
  expect(enter(99)).toBeTruthy()
  // One that says nothing would hold its place until it timed out.
  expect(forwarding.enterHop(hopHeaders(KEY, '192.0.2.1'))).toBeNull()
  expect(forwarding.enterHop({})).toBeUndefined()
})

it('keeps an existing origin when a different computer presents the same hash', async () => {
  const relay = await scheduler()
  relay.switchTo('all')
  const host = computer(ACCOUNT)
  await relay.connect(host)
  const own = { ...computer(ACCOUNT), relayDeviceId: 'phone', owningControlGeneration: 1 }
  const { store } = relay.forwarding
  await store.recordDirectAuthorization({ ...own, directAuthId: 'own', deadline: Date.now() + 20_000 })
  await store.installCredential({
    ...own, reqId: 'own', newResumeTokenHash: `c${HASH}`,
    authorization: { mode: 'authenticated-direct', directAuthId: 'own' }
  })
  expect((await installThere(relay, host, `c${HASH}`)).status).not.toBe(200)
  expect(await store.revokeInstalledBy('hk')).toMatchObject({ devices: 0 })
  expect(await relay.db.query('SELECT relay_host_id FROM relay_devices WHERE revoked_at IS NULL'))
    .toEqual([{ relay_host_id: own.relayHostId }])
})

it('retains outstanding review totals through a legacy route rewrite', async () => {
  const relay = await scheduler()
  const file = new RelayRouteFile(relay.dir)
  const state = file.read()
  state.review = { source: 'test', confirmed: 0, change: 1, rows: [
    { userId: ACCOUNT, reason: 'held', bytes: 107, desktopBytes: 0, at: Date.now(), change: 1 }
  ] }
  file.write(state)
  const { review, ...legacy } = state
  writeFileSync(join(relay.dir, 'relay-route.json'), JSON.stringify(legacy))
  expect(file.read().review).toEqual(review)
})

it('preserves unknown account totals across review acknowledgements', async () => {
  const relay = await scheduler()
  const review = relay.forwarding.route!.review
  const add = (user_id: string, bytes: number) =>
    review.add('unticketed', [{ user_id, bytes, desktop_bytes: bytes }])
  add('unknown-a', 500)
  review.confirm(review.status()!)
  add('unknown-b', 700)
  expect(reviewOf(relay)).toEqual([['0', 'unticketed', 1200, 1200]])
  add('9223372036854775808', Number.MAX_SAFE_INTEGER)
  expect(reviewOf(relay)).toEqual([['0', 'unticketed', Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER]])
})

it.each(['us', 'hk', 'restored', 'replaced', 'grace reply lost', 'reply lost', 'write failed'])(
  'ends forwarder installs and disconnects their phones after %s', async (scenario) => {
    const relay = await scheduler()
    const { store } = relay.forwarding
    const host = computer(ACCOUNT)
    const device = { ...host, relayDeviceId: 'phone', owningControlGeneration: 1 }
    const install = async (cell: string, id: string, hash = `c${HASH}`) => {
      await store.recordDirectAuthorization({ ...device, directAuthId: id, deadline: Date.now() + 20_000 })
      await store.installCredential({
        ...device, reqId: id, newResumeTokenHash: hash,
        authorization: { mode: 'authenticated-direct', directAuthId: id }
      }, cell)
    }
    if (scenario === 'us' || scenario === 'restored' || scenario === 'replaced') {
      await install('us', 'first')
    }
    if (scenario === 'restored') {
      await store.revoke(host, 'phone')
    }
    if (scenario === 'replaced') {
      await install('hk', 'second', `d${HASH}`)
    }
    await install('hk', 'forwarded')
    if (scenario === 'hk') {
      await install('us', 'last')
    }
    const graceOnly = scenario === 'grace reply lost'
    if (graceOnly) {
      await install('us', 'current', `e${HASH}`)
    }
    await store.createInvite(host, 'next', 'hk')
    relay.connected.add(host)
    relay.switchTo('us', [], 0, { disabled: true, revoke_installed: true })
    onTestFinished(() => { vi.restoreAllMocks() })
    const revoke = store.revokeInstalledBy.bind(store)
    vi.spyOn(store, 'revokeInstalledBy').mockImplementationOnce(async (cell, revision) => {
      const result = await revoke(cell, revision)
      if (scenario.endsWith('reply lost')) {
        throw new Error('lost commit reply')
      }
      if (scenario === 'write failed') {
        vi.spyOn(RelayRouteFile.prototype, 'write').mockImplementationOnce(() => {
          throw new Error('disk full')
        })
      }
      return result
    })
    await vi.advanceTimersByTimeAsync(10_000)
    expect([...relay.connected]).toEqual([])
    const counts = { devices: graceOnly ? 0 : 1, new_devices: graceOnly ? 0 : 1, invites: 1 }
    expect(relay.forwarding.route!.status().revoked).toEqual(counts)
    expect(new RelayRouteFile(relay.dir).read().revoked).toMatchObject(counts)
    expect(await relay.db.query('SELECT current_hash FROM relay_devices WHERE revoked_at IS NULL'))
      .toEqual(graceOnly ? [{ current_hash: `e${HASH}` }] : [])
  }
)

it.each(['', '{"rows":'])('preserves corrupt review data on startup (%s)', async (text) => {
  const { dir } = await scheduler()
  const name = 'relay-usage-review.json'
  writeFileSync(join(dir, name), text)
  expect(new RelayRouteFile(dir).read().review).toBeUndefined()
  const copy = readdirSync(dir).find((entry) => entry.startsWith(`${name}.corrupt-`))
  expect(readFileSync(join(dir, copy!), 'utf8')).toBe(text)
})

it('keeps the previous key expired through successive scheduler starts', async () => {
  const previous = 'z'.repeat(40)
  const until = Date.now() + MINUTE
  for (const offset of [-1000, 0, MINUTE, 8 * 24 * 60 * MINUTE]) {
    vi.setSystemTime(until + offset)
    const config = readForwardingConfig({
      APIMES_STUDIO_RELAY_FORWARDER_URL: HK,
      APIMES_STUDIO_RELAY_FORWARDER_KEY: KEY,
      APIMES_STUDIO_RELAY_FORWARDER_PREVIOUS_KEY: previous,
      APIMES_STUDIO_RELAY_FORWARDER_PREVIOUS_KEY_UNTIL: new Date(until).toISOString()
    })
    if (config?.side !== 'scheduler') {
      throw new Error('expected scheduler')
    }
    const relay = await scheduler(undefined, undefined, undefined, config.previous)
    expect(relay.forwarding.sourceOf(hopHeaders(previous, '192.0.2.1')))
      .toBe(offset < 0 ? 'hop:192.0.2.1' : undefined)
    relay.forwarding.stop()
  }
})

it('rejects another node and stale epochs across moves, keeps late receipts separate', async () => {
  const journal = batchJournal()
  const next = 'https://b.example.test'
  const second = 'second'.repeat(7)
  const nodes = [HK, next].map((url, i) => ({
    id: i ? 'fwd02' : 'hk',
    name: i ? 'B' : 'A',
    url,
    enabled: true,
    capacity: 4,
    max_mbps: 100,
    limit_bytes: 50_000_000_000,
    key: i ? second : KEY,
    batch: 'test' + i,
    previous: undefined
  }))
  journal.peers.set('hk', journal)
  journal.peers.set(
    'fwd02',
    new ReportJournal(':memory:', journal.api, 'admin', { ...journal.api, cell: 'fwd02' })
  )
  const relay = await scheduler(undefined, undefined, journal, undefined, nodes)
  const fleet = relay.forwarding.fleet!
  const policy = JSON.parse(
    readFileSync(new URL('../../forwarder/protocol-v2.json', import.meta.url), 'utf8')
  )
  await relay.ask('heartbeat', { controls: [], trafficCounter: 2000 }, second)
  const host = computer(ACCOUNT)
  const move = async (target: string) => {
    policy.revision++
    policy.overrides[ACCOUNT] = target
    fleet.applySettings(policy)
    return relay.forwarding.assignments.assign(host, undefined, undefined, undefined, { hostRequested: true })
  }
  const first = await move('hk')
  expect(first.cellUrl).toBe(HK)
  const other = await move('fwd02')
  expect(other.cellUrl).toBe(next)
  expect(other.assignmentEpoch).toBeGreaterThan(first.assignmentEpoch)
  const verify = async (key: string, assignmentEpoch: number) =>
    (await relay.ask('verify', { ...host, assignmentEpoch }, key)).body.result
  expect(await verify(KEY, other.assignmentEpoch)).toBe(false)
  expect(await verify(second, first.assignmentEpoch)).toBe(false)
  expect(await verify(second, other.assignmentEpoch)).toBe(true)
  for (const [cell, key] of [
    ['fwd02', second],
    ['hk', KEY]
  ] as const) {
    const accounts = [{ user_id: ACCOUNT, hosts: 0, phones: 0, bytes: 77, desktops: 0, desktop_bytes: 0 }]
    const batch = { ...usageBatch(1, accounts), cell, payload: JSON.stringify({ cell, accounts }) }
    expect((await relay.ask('site/report/batch', batch, key)).status).toBe(200)
    expect((await relay.ask('site/report/batch', batch, key === KEY ? second : KEY)).status).toBe(503)
  }
  const primary = await move('us')
  expect(primary.assignmentEpoch).toBeGreaterThan(other.assignmentEpoch)
  expect(primary.cellUrl).toBe('https://us.example.test')
  const back = await move('hk')
  expect(back.assignmentEpoch).toBeGreaterThan(primary.assignmentEpoch)
  policy.nodes.fwd02.disabled = true
  policy.revision++
  fleet.applySettings(policy)
  expect(await verify(KEY, back.assignmentEpoch)).toBe(true)
  expect(await verify(KEY, first.assignmentEpoch)).toBe(false)
  fleet.applySettings({ ...policy, revision: 1, default_target: 'us', overrides: {} })
  expect(await verify(KEY, back.assignmentEpoch)).toBe(true)
  await vi.advanceTimersByTimeAsync(49000)
  expect(fleet.routes.get('hk')!.status().fallback?.reason).toBe('unhealthy')
  await relay.heartbeat()
  policy.revision++
  fleet.applySettings(policy)
  expect((await relay.connect(host)).on).toBe('us')
  policy.nodes.hk.revision++
  policy.revision++
  fleet.applySettings(policy)
  expect((await relay.connect(host)).on).toBe('hk')
})
