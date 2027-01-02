import { computer, HK, KEY, scheduler, batchJournal, usageBatch } from './scheduler.test-support.js'
import { Fleet } from './fleet.js'
import { join } from 'node:path'
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { expect, it, vi, onTestFinished } from 'vitest'
import { ReportJournal, envelope } from '../accounts/report-journal.js'

const ACCOUNT = '101'

async function setup() {
  vi.useFakeTimers()
  onTestFinished(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })
  const presence = new Map<string, string | null>()
  vi.stubGlobal('fetch', async (url: URL, init: RequestInit) => {
    if (url.pathname === '/health') {
      return Response.json({ ok: true })
    }
    const batch = envelope.parse(JSON.parse(String(init.body)))
    presence.set(batch.cell, new Headers(init.headers).get('x-relay-online'))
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
  const policy = JSON.parse(readFileSync(new URL('../../forwarder/protocol-v2.json', import.meta.url), 'utf8'))
  await relay.ask('heartbeat', { controls: [], trafficCounter: 2000 }, second)
  return { relay, fleet, nodes, policy, journal, presence }
}

it('restarts with one computer on separate accounts and isolates a returning duplicate placement', async () => {
  const { relay, nodes, policy, fleet, journal } = await setup()
  policy.overrides = { 101: 'hk', 202: 'fwd02' }
  fleet.applySettings(policy)
  const a = computer('101')
  const b = { ...a, userId: '202' }
  const other = computer('101')
  for (const id of [a, b, other]) {
    await relay.connect(id)
  }
  relay.forwarding.stop()
  const restored = new Fleet(nodes, relay.dir, journal)
  expect(restored.routes.get('hk')!.isPlaced(a)).toBe(true)
  expect(restored.routes.get('fwd02')!.isPlaced(b)).toBe(true)
  const removed = new Fleet([nodes[0]!], relay.dir, journal)
  expect(removed.routes.size).toBe(1)
  const path = join(relay.dir, 'nodes', 'fwd02', 'relay-route.json')
  const data = JSON.parse(readFileSync(path, 'utf8'))
  data.placed.push(a, null)
  writeFileSync(path, JSON.stringify(data))
  const returned = new Fleet(nodes, relay.dir, journal)
  expect(returned.routes.get('hk')!.isPlaced(a)).toBe(false)
  expect(returned.routes.get('fwd02')!.isPlaced(a)).toBe(false)
  expect(returned.routes.get('hk')!.isPlaced(other)).toBe(true)
  expect(returned.routes.get('fwd02')!.isPlaced(b)).toBe(true)
})

it('invites at most one waiting computer per free slot and backs off after reconnect', async () => {
  const { relay, nodes, policy, fleet } = await setup()
  nodes[0]!.capacity = 1
  policy.overrides = {}
  fleet.applySettings(policy)
  const waiting = Array.from({ length: 20 }, () => computer('101'))
  for (const host of waiting) {
    relay.connected.add(host)
  }
  await vi.advanceTimersByTimeAsync(3000)
  expect(relay.connected.size).toBe(19)
  const asked = waiting.find((h) => !relay.connected.has(h))!
  relay.connected.add(asked)
  await vi.advanceTimersByTimeAsync(3000)
  expect(relay.connected.has(asked)).toBe(true)
  expect(relay.connected.size).toBe(20)
})

it('rejects another node and stale epochs across moves, keeps late receipts separate', async () => {
  const { relay, policy, fleet, presence } = await setup()
  const second = 'second'.repeat(7)
  const next = 'https://b.example.test'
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
    expect((await relay.ask('site/report/batch', batch, key, true)).status).toBe(200)
    expect((await relay.ask('site/report/batch', batch, key === KEY ? second : KEY)).status).toBe(503)
  }
  expect(presence.get('hk')).toBe('AA==')
  expect(presence.get('fwd02')).toBe('AQ==')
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

it('reports invalid fleet policy but enforces an explicit stop without disabling other peers', async () => {
  const { policy, fleet } = await setup()
  fleet.applySettings(policy)
  policy.revision++
  policy.nodes.hk.disabled = true
  policy.nodes.fwd02.limit_bytes = -1
  fleet.applySettings(policy)
  expect(fleet.status().policy_error).toBe('invalid')
  expect(fleet.routes.get('hk')!.disabled).toBe(true)
  expect(fleet.routes.get('fwd02')!.disabled).toBe(false)
})

it('persists the stop revision from a rejected policy and requires a newer enable after restart', async () => {
  const { policy, fleet, relay, nodes, journal } = await setup()
  fleet.applySettings(policy)
  const stopped = structuredClone(policy)
  stopped.revision = 12
  stopped.nodes.hk.revision = 9
  stopped.nodes.hk.disabled = true
  stopped.nodes.fwd02.limit_bytes = -1
  fleet.applySettings(stopped)

  const checkStop = (current: Fleet) => {
    const route = current.routes.get('hk')!
    expect(route.retryRevision).toBe(9)
    expect(route.policyRevision).toBe(12)
    for (const [revision, nodeRevision] of [
      [13, 8],
      [13, 9],
      [12, 10],
      [11, 10]
    ] as const) {
      const replay = structuredClone(policy)
      replay.revision = revision
      replay.nodes.hk.revision = nodeRevision
      current.applySettings(replay)
      expect(current.status().policy_error).toBe('stale')
      expect(route.disabled).toBe(true)
      expect(journal.disabledPeers.has('hk')).toBe(true)
      expect(route.retryRevision).toBe(9)
      expect(route.policyRevision).toBe(12)
    }
  }
  checkStop(fleet)
  const restored = new Fleet(nodes, relay.dir, journal)
  checkStop(restored)
  policy.revision = 13
  policy.nodes.hk.revision = 10
  restored.applySettings(policy)
  expect(restored.routes.get('hk')!.disabled).toBe(false)
  expect(journal.disabledPeers.has('hk')).toBe(false)
  expect(new Fleet(nodes, relay.dir, journal).routes.get('hk')!.retryRevision).toBe(10)
})

it('changes live peers without accepting a retired key or another journal generation', async () => {
  vi.stubEnv('APIMES_STUDIO_RELAY_REGISTRY_ROOT', 'test-only-registry-root-for-pg-12345')
  vi.stubEnv('APIMES_STUDIO_RELAY_REGISTRY_DOMAIN', 'example.test')
  onTestFinished(() => {
    vi.unstubAllEnvs()
  })
  const { relay, fleet, policy, journal, nodes } = await setup()
  const generation = '304f13a0-18b8-447c-94a7-fae35fec8000'
  const registration = { generation, name: 'C', url: 'https://c.example.test', capacity: 5, max_mbps: 20 }
  policy.nodes.alpha = { ...policy.nodes.fwd02, registration, draining: true }
  fleet.applySettings(policy)
  const key = fleet.routes.get('alpha')!.node!.key
  expect(fleet.status().nodes.alpha?.unused_generation).toBe(generation)
  const beat = {
    controls: [],
    trafficCounter: 1,
    evidence: { generation, sealed: false, boot: '304f13a0-18b8-447c-94a7-fae35fec8003' }
  }
  expect((await relay.ask('heartbeat', beat, key)).status).toBe(200)
  expect(fleet.status().nodes.alpha?.unused_generation).toBeUndefined()
  const duplicate = structuredClone(beat)
  duplicate.evidence.boot = '304f13a0-18b8-447c-94a7-fae35fec8004'
  expect((await relay.ask('heartbeat', duplicate, key)).status).not.toBe(200)
  policy.revision++
  const missing = structuredClone(policy)
  missing.default_target = 'alpha'
  delete missing.nodes.alpha.registration
  fleet.applySettings(missing)
  expect.soft(fleet.status().policy_error).toBe('registration')
  expect.soft(journal.readRegistry().default_target).toBe('hk')
  fleet.routes.get('hk')!.node!.evidence = beat.evidence
  policy.nodes.alpha.maintenance = true
  fleet.applySettings(policy)
  beat.evidence.sealed = true
  await relay.ask('heartbeat', beat, key)
  policy.revision++
  policy.nodes.alpha.retired = true
  policy.nodes.alpha.disabled = true
  const unsafe = structuredClone(policy)
  unsafe.default_target = 'us'
  unsafe.overrides = {}
  fleet.applySettings(unsafe)
  expect.soft(fleet.status().policy_error).toBe('registration')
  expect.soft(fleet.routes.has('alpha')).toBe(true)
  const full = structuredClone(policy)
  full.nodes.hk.limit_bytes = 1
  fleet.routes.get('hk')!.node!.capacity = 0
  fleet.applySettings(full)
  expect(fleet.status().policy_error).toBe('registration')
  fleet.routes.get('hk')!.node!.capacity = 4
  const before = journal.readRegistry()
  const save = vi.spyOn(journal, 'saveRegistry').mockImplementationOnce(() => {
    throw new Error('disk full')
  })
  fleet.applySettings(policy)
  save.mockRestore()
  expect(journal.readRegistry()).toEqual(before)
  expect(fleet.routes.has('alpha')).toBe(true)
  fleet.applySettings(policy)
  expect((await relay.ask('heartbeat', beat, key)).status).toBe(404)
  policy.revision++
  policy.nodes.alpha.retired = false
  policy.nodes.alpha.disabled = false
  policy.nodes.alpha.maintenance = false
  policy.nodes.alpha.revision++
  const reboot = new Fleet([...nodes], relay.dir, journal)
  reboot.applySettings(policy)
  expect.soft(reboot.status().policy_error).toBe('registration')
  expect.soft(reboot.routes.has('alpha')).toBe(false)
  registration.generation = '304f13a0-18b8-447c-94a7-fae35fec8001'
  fleet.applySettings(policy)
  const next = fleet.routes.get('alpha')!.node!.key
  expect((await relay.ask('heartbeat', beat, key)).status).toBe(404)
  expect((await relay.ask('heartbeat', beat, next)).status).not.toBe(200)
  beat.evidence.generation = registration.generation
  expect((await relay.ask('heartbeat', beat, next)).status).toBe(200)
})

it('drains existing controls naturally while a new computer takes the updated route', async () => {
  const { relay, policy, fleet } = await setup()
  policy.overrides = {}
  fleet.applySettings(policy)
  const active = computer('101')
  expect((await relay.connect(active)).on).toBe('hk')
  await relay.heartbeat([active])
  policy.nodes.hk.draining = true
  policy.default_target = 'fwd02'
  policy.revision++
  fleet.applySettings(policy)
  expect(await relay.heartbeat([active])).toMatchObject({ leave: [] })
  const fresh = computer('101')
  const answer = await relay.forwarding.assignments.assign(fresh, undefined, undefined, undefined, {
    hostRequested: true
  })
  expect(answer.cellUrl).toBe('https://b.example.test')
  expect(fleet.routes.get('hk')!.isPlaced(active)).toBe(true)
  fleet.routes.get('fwd02')!.node!.evidence = { sealed: false }
  policy.nodes.hk.maintenance = true
  policy.revision++
  fleet.applySettings(policy)
  expect(await relay.heartbeat([active])).toMatchObject({ maintenance: true, leave: [] })
  await relay.heartbeat([])
  await vi.advanceTimersByTimeAsync(3000)
  expect(fleet.routes.get('hk')!.settlement.owes(active)).toBe(true)
  await vi.advanceTimersByTimeAsync(16000)
  await relay.heartbeat([])
  expect((await relay.ask('site/report/batch', usageBatch(1, []), KEY, true)).status).toBe(200)
  expect(fleet.routes.get('hk')!.reportable()).toHaveLength(0)
})

it('keeps draining placements through a late first heartbeat but expires a failed peer', async () => {
  const { relay, policy, fleet, nodes, journal } = await setup()
  policy.overrides = {}
  fleet.applySettings(policy)
  const host = computer('101')
  await relay.connect(host)
  await relay.heartbeat([host])
  policy.nodes.hk.draining = true
  policy.default_target = 'us'
  policy.revision++
  fleet.applySettings(policy)
  relay.forwarding.stop()
  const restored = new Fleet(nodes, relay.dir, journal).routes.get('hk')!
  restored.start({ reviewSessions() {} } as never)
  try {
    await vi.advanceTimersByTimeAsync(12000)
    expect(restored.heartbeat([host], 0)).toEqual([])
    await vi.advanceTimersByTimeAsync(60000)
    expect(restored.heartbeat([host], 0)).toEqual([host])
  } finally {
    restored.stop()
  }
})

it('withdraws only an unused generation and keeps the previous peer set on a failed multi-node update', async () => {
  vi.stubEnv('APIMES_STUDIO_RELAY_REGISTRY_ROOT', 'test-only-registry-root-for-pg-12345')
  vi.stubEnv('APIMES_STUDIO_RELAY_REGISTRY_DOMAIN', 'example.test')
  onTestFinished(() => {
    vi.unstubAllEnvs()
  })
  const { fleet, policy, journal, relay } = await setup()
  const generation = '304f13a0-18b8-447c-94a7-fae35fec8020'
  const registration = { generation, name: 'Draft', url: 'https://draft.example.test', capacity: 3, max_mbps: 20 }
  policy.nodes.draft = { ...policy.nodes.hk, registration, draining: true }
  fleet.applySettings(policy)
  const key = fleet.routes.get('draft')!.node!.key
  const heartbeat = relay.ask(
    'heartbeat',
    {
      controls: [],
      trafficCounter: 0,
      evidence: { generation, sealed: false, boot: '304f13a0-18b8-447c-94a7-fae35fec8021' }
    },
    key
  )
  policy.revision++
  policy.nodes.draft.withdraw_by = 7
  fleet.applySettings(policy)
  expect((await heartbeat).status).not.toBe(200)
  expect(fleet.status().nodes.draft?.frozen_generation).toBe(generation)
  expect(journal.peers.get('draft')!.hasWriter()).toBe(false)
  const previous = journal.readRegistry()
  delete policy.nodes.draft.withdraw_by
  policy.revision++
  Object.assign(policy.nodes.draft, { retired: true, withdrawn: true, disabled: true })
  const bad = structuredClone(policy)
  bad.nodes.invalid = { ...bad.nodes.hk, registration: { ...registration, url: 'https://invalid.test' } }
  fleet.applySettings(bad)
  expect(fleet.status().policy_error).toBe('registration')
  expect(journal.readRegistry()).toEqual(previous)
  expect(fleet.routes.has('draft')).toBe(true)
  fleet.applySettings(policy)
  expect(fleet.status().policy_error).toBeUndefined()
  expect(journal.peers.has('draft')).toBe(false)
  expect((await relay.ask('heartbeat', { controls: [], trafficCounter: 0 }, key)).status).toBe(404)
})
