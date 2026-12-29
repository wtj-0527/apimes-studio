// Guards sign-out on the edge: a computer whose account session ended must lose its control and
// phones, one question covers every host, and no answer from APIMes, or a renewed sign-in, cuts anyone.
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import type * as Jwt from '../src/jwt'
import { EDGE_URL, fakeObjectState, stubObjectGlobals } from './director-fixture'

vi.mock('cloudflare:workers', () => ({
  DurableObject: class {
    constructor(
      readonly ctx: unknown,
      readonly env: unknown
    ) {}
  }
}))
const verdict = vi.hoisted(() => ({ next: null as unknown }))
vi.mock('../src/jwt', async (original) => ({
  ...(await original<typeof Jwt>()),
  verifyRelayJwt: async () => verdict.next
}))
const { USER, setup } = await import('./host-control-fixture')
const { SessionWatch, SESSION_WATCH_RETRY_MS } = await import('../src/session-watch')
const { ENDED_SESSIONS_BATCH } = await import('../../relay/src/accounts/ended-sessions')

const CHECK_MS = 20_000

beforeAll(stubObjectGlobals)
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(1_800_000_000_000)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  stubObjectGlobals()
})

function edge() {
  const hosts = new Map<string, ReturnType<typeof setup>>()
  const vars = { RELAY_REPORT_URL: 'https://apimes.test/api/v1/studio-plan/relay/report', RELAY_REPORT_SECRET: 'secret' }
  const state = fakeObjectState()
  const watch = new SessionWatch(state.ctx as never, { ...vars, HOST_RELAY: { idFromName: (id: string) => id, get: (id: string) => hosts.get(id)!.relay } } as never)
  const reach = { watch: true }
  const ended = new Set<string>()
  const asked: { url: string; secret: string | null; ids: string[] }[] = []
  const answer = { status: 200, broken: '' }
  vi.stubGlobal('fetch', async (url: URL, init: RequestInit) => {
    const { sessionIds } = JSON.parse(String(init.body)) as { sessionIds: string[] }
    asked.push({ url: String(url), secret: new Headers(init.headers).get('authorization'), ids: sessionIds })
    return Response.json({ ended: sessionIds.filter((id) => ended.has(id)) }, { status: sessionIds.includes(answer.broken) ? 400 : answer.status })
  })
  const signIn = async (sessionId?: string) => {
    const h = setup()
    Object.assign(h.env, vars, {
      SESSION_WATCH: {
        idFromName: (name: string) => name,
        get: () => ({
          watch: async (...args: [string, string, number]) => {
            if (!reach.watch) { throw new Error('unreachable') }
            await watch.watch(...args)
          }
        })
      }
    })
    const closed: { code: number; reason: string }[] = []
    h.env.SPLICE_RELAY = { idFromName: (n: string) => n, get: () => ({ closeSplice: async (_id: string, code: number, reason: string) => void closed.push({ code, reason }) }) }
    hosts.set(h.key.relayHostId, h)
    if (sessionId) { Object.assign(h.claims, { sessionId }) }
    const { assignmentEpoch } = (await h.relay.directorAssign({ userId: USER, relayHostId: h.key.relayHostId, cellUrl: EDGE_URL })) as { assignmentEpoch: number }
    const ws = await h.activate(assignmentEpoch)
    expect(ws.attachment?.phase).toBe('active')
    // A phone on the host, as the object records it.
    const connId = `${h.key.relayHostId}.0.phone`
    const saveConns = Reflect.get(h.relay, 'saveConns') as (conns: unknown) => Promise<void>
    await saveConns.call(h.relay, { [connId]: { phase: 'active', generation: 1, reservation: {} } })
    const refresh = (claims: object) => {
      verdict.next = { ok: true, claims: { ...h.claims, exp: h.claims.exp + 60_000, ...claims } }
      return h.relay.webSocketMessage(ws as never, JSON.stringify({ type: 'auth-refresh', relayJwt: 'token' }))
    }
    return { h, ws, closed, refresh, assignmentEpoch }
  }
  const round = async () => {
    vi.setSystemTime(Date.now() + CHECK_MS)
    await state.ctx.storage.deleteAlarm()
    await watch.alarm()
  }
  return { watch, signIn, round, ended, asked, answer, reach, state }
}

it('ends a signed-out computer with its phones, asking once for every host', async () => {
  const e = edge()
  const gone = await e.signIn('41')
  const stays = await e.signIn('42')
  const older = await e.signIn()
  await e.round()
  expect(e.asked).toEqual([{ url: 'https://apimes.test/api/v1/studio-plan/relay/ended-sessions', secret: 'Bearer secret', ids: ['41', '42'] }])
  expect(gone.ws.closed).toBeNull()

  e.ended.add('41')
  await e.round()
  expect(gone.ws.closed?.code).toBe(4401)
  expect(gone.closed).toEqual([{ code: 4408, reason: 'host signed out' }])
  for (const other of [stays, older]) {
    expect(other.ws.closed).toBeNull()
    expect(other.closed).toEqual([])
  }
  // Its unexpired token opens nothing more; signing in again does.
  const again = await gone.h.relay.fetch(
    new Request('https://edge.internal/', { headers: { 'x-edge-kind': 'control', 'x-edge-origin': EDGE_URL, 'x-edge-claims': JSON.stringify(gone.h.claims) } })
  )
  expect(again.status).toBe(401)
  Object.assign(gone.h.claims, { sessionId: '43' })
  expect((await gone.h.activate(gone.assignmentEpoch)).attachment?.phase).toBe('active')
})

it('keeps everyone connected while APIMes cannot say, and catches up after', async () => {
  const e = edge()
  const { ws } = await e.signIn('41')
  e.ended.add('41')
  for (const status of [404, 500, 401]) {
    e.answer.status = status
    await e.round()
    expect(ws.closed).toBeNull()
    expect(await e.state.ctx.storage.getAlarm()).toBe(Date.now() + CHECK_MS)
  }
  e.answer.status = 200
  await e.round()
  expect(ws.closed?.code).toBe(4401)
})

it('judges a computer by its latest token, also while it is between networks', async () => {
  const e = edge()
  const { h, ws, closed, refresh } = await e.signIn('41')
  await refresh({ sessionId: '42' })
  // The socket is lost; the phones wait out the grace for the host to come back.
  await h.relay.webSocketClose(ws as never, 1006, '')
  e.ended.add('41')
  await e.round()
  expect(closed).toEqual([])
  e.ended.add('42')
  await e.round()
  expect(closed).toEqual([{ code: 4408, reason: 'host signed out' }])
})

it('registers a session again when the watch object could not be reached', async () => {
  const e = edge()
  e.reach.watch = false
  const { h, ws } = await e.signIn('41')
  e.reach.watch = true
  expect(await h.state.ctx.storage.getAlarm()).toBeLessThanOrEqual(Date.now() + SESSION_WATCH_RETRY_MS)
  vi.setSystemTime(Date.now() + SESSION_WATCH_RETRY_MS)
  await h.relay.alarm()
  e.ended.add('41')
  await e.round()
  expect(ws.closed?.code).toBe(4401)
})

it('asks the later batches when one fails', async () => {
  const e = edge()
  // Sorts before the computer's session, and fills the first batch.
  for (let i = 0; i < ENDED_SESSIONS_BATCH; i += 1) { await e.watch.watch(`0${i}`, 'elsewhere', Date.now() + 3_600_000) }
  const { ws } = await e.signIn('41')
  e.answer.broken = '00'
  e.ended.add('41')
  await e.round()
  expect(e.asked.map(({ ids }) => [ids.length, ids.includes('41')])).toEqual([[ENDED_SESSIONS_BATCH, false], [1, true]])
  expect(ws.closed?.code).toBe(4401)
})
