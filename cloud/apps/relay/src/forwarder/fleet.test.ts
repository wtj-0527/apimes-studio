import { computer, HK, KEY, scheduler, batchJournal, usageBatch } from './scheduler.test-support.js'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { expect, it, vi, onTestFinished } from 'vitest'
import { ReportJournal, envelope } from '../accounts/report-journal.js'

const ACCOUNT = '101'

it('rejects another node and stale epochs across moves, keeps late receipts separate', async () => {
  vi.useFakeTimers()
  onTestFinished(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })
  vi.stubGlobal('fetch', async (url: URL, init: RequestInit) => {
    if (url.pathname === '/health') {
      return Response.json({ ok: true })
    }
    const batch = envelope.parse(JSON.parse(String(init.body)))
    return Response.json({
      version: 1,
      generation: batch.generation,
      sequence: batch.sequence,
      cell: batch.cell,
      day: '2027-01-02',
      sha256: createHash('sha256').update(batch.payload).digest('hex')
    })
  })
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
    batch: `test${i}`,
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
