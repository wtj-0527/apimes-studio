// @orca-isolated-worker
import { setTimeout as delay } from 'node:timers/promises'
import { expect, it, vi } from 'vitest'
import { reply, session, type Reply } from './desktop-renewal.test-support.js'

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
    // A timer may fire up to a millisecond early by performance.now().
    expect(attempts[2]!.at - attempts[1]!.at).toBeGreaterThanOrEqual(wait - 1)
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
    const { faults, renew, closed } = await session(context, { life: '5s' })
    faults.push(...Array.from({ length: 50 }, () => reply(502)))
    await renew()
    expect(await closed).toBe(4006)
    // Ticket times are whole seconds.
    expect(Date.now() - started).toBeLessThanOrEqual(5250)
  }
)

it.concurrent.for([
  ['wrong', 'x'.repeat(43)],
  ['missing', '']
])('never consumes for a %s request id', { timeout: 15000 }, async ([, id], context) => {
  const { faults, attempts, messages, renew, closed } = await session(context)
  faults.push(...Array.from({ length: 50 }, () => () => {}))
  const { nonce } = await renew()
  await vi.waitFor(() => expect(attempts).toHaveLength(2), 7000)
  for (let i = 0; i < 20; i++) {
    await renew(nonce, id)
    await delay(50)
  }
  expect(attempts).toHaveLength(2)
  expect(messages).toHaveLength(1)
  await closed
})

it.concurrent.for<[string, Reply[], number]>([
  ['hung', [() => {}], 3],
  [
    'spent its ticket',
    [
      (res, spend) => {
        spend()
        res.destroy()
      },
      reply(409, 'conflict')
    ],
    6
  ]
])(
  'paces repeated renewals after an attempt %s',
  { timeout: 15000 },
  async ([, replies, most], context) => {
    const { faults, attempts, messages, renew, ws } = await session(context)
    const { nonce } = messages[0]!
    const end = performance.now() + 3300
    while (performance.now() < end) {
      if (!faults.length) {
        faults.push(...replies)
      }
      await renew(nonce)
      await delay(50)
    }
    expect(attempts.length - 1).toBeGreaterThan(1)
    expect(attempts.length - 1).toBeLessThanOrEqual(most)
    faults.length = 0
    await delay(1600)
    await renew(nonce)
    await vi.waitFor(() => expect(messages).toHaveLength(2), 7000)
    expect(ws.readyState).toBe(1)
  }
)

it.concurrent(
  'renews with the ticket sent after 5 silent seconds',
  { timeout: 15000 },
  async (context) => {
    const { faults, attempts, messages, renew, ws } = await session(context)
    faults.push(
      () => {},
      () => {}
    )
    const { nonce } = await renew()
    await delay(5000)
    expect(messages).toHaveLength(1)
    const { ticket } = await renew(nonce)
    await vi.waitFor(() => expect(messages).toHaveLength(2), 7000)
    expect(attempts.at(-1)!.ticket).toBe(ticket)
    expect(ws.readyState).toBe(1)
  }
)

it.concurrent(
  'keeps a host whose renewals arrive in a burst',
  { timeout: 15000 },
  async (context) => {
    const { attempts, messages, renew, prove, ws } = await session(context, { side: 'host' })
    const proven = prove()
    const { nonce } = await renew()
    await renew(nonce)
    await renew(nonce)
    await proven
    await vi.waitFor(() => expect(messages.at(-1)!.type).toBe('leased'), 7000)
    expect(messages.at(-1)!.requestId).toBe(nonce)
    await renew(nonce)
    await delay(300)
    expect(attempts).toHaveLength(2)
    expect(ws.readyState).toBe(1)
  }
)
