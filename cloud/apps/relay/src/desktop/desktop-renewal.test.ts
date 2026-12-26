// @orca-isolated-worker
import { once } from 'node:events'
import type { ServerResponse } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import type { WebSocket } from 'ws'
import { expect, it, vi, type TestContext } from 'vitest'
import { credentials, relayFixture } from './desktop-relay.test-support.js'

type Reply = (res: ServerResponse, spend: () => void) => void
const reply =
  (status: number, error?: string, headers = {}): Reply =>
  (res) =>
    res.writeHead(status, headers).end(JSON.stringify({ error }))

async function session({ onTestFinished }: TestContext, life = '30s') {
  const owner = await credentials()
  const faults: Reply[] = []
  const attempts: { ticket: string; at: number }[] = []
  const spent = new Set<string>()
  const fixture = await relayFixture(owner, async (req, res) => {
    let body = ''
    for await (const data of req) {
      body += data
    }
    if (req.url !== '/desktop-consume') {
      return
    }
    const { ticket } = JSON.parse(body)
    attempts.push({ ticket, at: performance.now() })
    const fault = faults.shift()
    if (fault) {
      return fault(res, () => spent.add(ticket))
    }
    if (spent.has(ticket)) {
      return reply(409, 'conflict')(res, () => {})
    }
    spent.add(ticket)
    res.end(JSON.stringify({ serverNow: Date.now() }))
  })
  onTestFinished(fixture.close)
  const messages: { type: string; nonce: string; requestId: string }[] = []
  const { ws, requestId } = await fixture.open(await owner.ticket('device', '1', life))
  ws.on('message', (raw) => messages.push(JSON.parse(String(raw))))
  const closed = once(ws, 'close').then(([code]) => code as number)
  await vi.waitFor(() => expect(messages).toHaveLength(1), 7000)
  await delay(1600)
  async function renew(nonce = messages.at(-1)!.nonce) {
    const ticket = await owner.ticket('device')
    ws.send(JSON.stringify({ ...owner.proof(ticket, nonce), requestId: nonce }))
    return { ticket, nonce }
  }
  return { ws: ws as WebSocket, requestId, faults, attempts, messages, closed, renew }
}
it.concurrent.for<[string, Reply, number]>([
  ['429', reply(429, 'rate_limited', { 'retry-after': '1' }), 1000],
  ['502', reply(502), 150],
  ['a reset connection', (res) => res.destroy(), 150],
  ['a hung request', () => {}, 4000]
])(
  'retries an established renewal after %s',
  { timeout: 15000 },
  async ([, fault, wait], context) => {
    const { faults, attempts, messages, renew, ws } = await session(context)
    faults.push(fault)
    const { ticket, nonce } = await renew()
    await vi.waitFor(() => expect(messages).toHaveLength(2), 7000)
    expect(messages[1]).toMatchObject({ type: 'leased', requestId: nonce })
    expect(attempts.slice(1).map((attempt) => attempt.ticket)).toEqual([ticket, ticket])
    expect(attempts[2]!.at - attempts[1]!.at).toBeGreaterThanOrEqual(wait)
    expect(ws.readyState).toBe(1)
  }
)

it.concurrent(
  'accepts a fresh ticket after an unanswered attempt spent the first',
  { timeout: 15000 },
  async (context) => {
    const { faults, attempts, messages, renew, ws } = await session(context)
    faults.push((res, spend) => {
      spend()
      res.destroy()
    })
    const { nonce } = await renew()
    await vi.waitFor(() => expect(attempts).toHaveLength(3), 7000)
    await delay(1600)
    expect(ws.readyState).toBe(1)
    expect(messages).toHaveLength(1)
    await renew(nonce)
    await vi.waitFor(() => expect(messages).toHaveLength(2), 7000)
    expect(messages[1]).toMatchObject({ type: 'leased', requestId: nonce })
  }
)

it.concurrent(
  'replaces a hung attempt and ignores a renewal that crossed its answer',
  { timeout: 15000 },
  async (context) => {
    const { faults, attempts, messages, renew, ws } = await session(context)
    faults.push(() => {})
    const { nonce } = await renew()
    await renew(nonce)
    await delay(1600)
    expect(attempts).toHaveLength(2)
    await renew(nonce)
    await vi.waitFor(() => expect(messages).toHaveLength(2), 7000)
    await renew(nonce)
    await delay(300)
    expect(ws.readyState).toBe(1)
    expect(attempts).toHaveLength(3)
  }
)

it.concurrent.for<[number, string]>([
  [410, 'revoked'],
  [403, 'desktop_disabled'],
  [410, 'expired']
])(
  'ends at once on %i %s between temporary failures',
  { timeout: 15000 },
  async ([status, error], context) => {
    const { faults, attempts, renew, closed } = await session(context)
    faults.push(reply(502), reply(status, error))
    await renew()
    expect(await closed).not.toBe(1000)
    expect(performance.now() - attempts[2]!.at).toBeLessThan(500)
    expect(attempts).toHaveLength(3)
  }
)

it.concurrent(
  'never outlives the granted ticket while renewals keep failing',
  { timeout: 15000 },
  async (context) => {
    const started = Date.now()
    const { faults, renew, closed } = await session(context, '5s')
    faults.push(...Array.from({ length: 50 }, () => reply(502)))
    await renew()
    expect(await closed).toBe(4006)
    // Ticket times are whole seconds.
    expect(Date.now() - started).toBeLessThanOrEqual(5250)
  }
)
