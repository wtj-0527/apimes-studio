// @orca-isolated-worker
import { expect, it, vi } from 'vitest'
import { reply, session, type Reply } from './desktop-renewal.test-support.js'

const lost: Reply = (res, spend) => {
  spend()
  res.destroy()
}
// Without a request id the client sends nothing more until it is answered or disconnected.
it.concurrent.for<[string, Reply[], number]>([
  ['its answer was reset', [lost], 1500],
  ['its answer never came', [(_, spend) => spend()], 6000],
  ['a long rate limit', [reply(429, 'rate_limited', { 'retry-after': '30' })], 1500],
  ['repeated failures', Array.from({ length: 50 }, () => reply(502)), 12000]
])(
  'disconnects a client without request ids after %s',
  { timeout: 25000 },
  async ([, replies, limit], context) => {
    const { faults, renew, closed } = await session(context, { legacy: true })
    faults.push(...replies)
    const started = performance.now()
    await renew()
    expect(await closed).toBe(4001)
    expect(performance.now() - started).toBeLessThan(limit)
  }
)

it.concurrent(
  'renews a client without request ids after a short failure',
  { timeout: 15000 },
  async (context) => {
    const { faults, messages, renew, ws } = await session(context, { legacy: true })
    faults.push(reply(502), reply(401, 'invalid_token'))
    await renew()
    await vi.waitFor(() => expect(messages).toHaveLength(2), 7000)
    expect(ws.readyState).toBe(1)
  }
)

it.concurrent(
  'retries when the report service refuses the relay itself, but not past the ticket',
  { timeout: 15000 },
  async (context) => {
    const { faults, attempts, renew, closed } = await session(context, { life: '5s' })
    faults.push(...Array.from({ length: 50 }, () => reply(401, 'invalid_token')))
    await renew()
    expect(await closed).toBe(4006)
    expect(attempts.length).toBeGreaterThan(3)
  }
)

it.concurrent.for<[string, Reply]>([
  ['401', reply(401, 'invalid_token')],
  ['403', reply(403, 'forbidden')],
  ['410', reply(410, 'revoked')]
])(
  'keeps sessions when the shared watch is refused with %s and still revokes one',
  { timeout: 15000 },
  async ([, refusal], context) => {
    let answer = (_body: string) => {}
    const watches: Reply[] = [
      refusal,
      refusal,
      (res) => {
        answer = (body) => res.end(body)
      }
    ]
    const { watched, closed, ws, grantId } = await session(context, { watches })
    await vi.waitFor(() => expect(watched).toHaveLength(3), 7000)
    expect(ws.readyState).toBe(1)
    answer(
      JSON.stringify({ serverNow: Date.now(), revoked: [{ grantId, revision: 2 }], suspended: [] })
    )
    expect(await closed).toBe(4004)
  }
)

it.concurrent('waits as long as the watch service asks', { timeout: 15000 }, async (context) => {
  const watches = [reply(429, 'rate_limited', { 'retry-after': '3' })]
  const { watched } = await session(context, { watches })
  await vi.waitFor(() => expect(watched).toHaveLength(2), 7000)
  expect(watched[1]! - watched[0]!).toBeGreaterThanOrEqual(2950)
})

it.concurrent.for<[string, number | undefined]>([
  ['9s', 4001],
  ['30s', undefined]
])(
  'leaves time to pair again when a rate limit outlasts a %s ticket',
  { timeout: 15000 },
  async ([life, code], context) => {
    const { faults, renew, closed } = await session(context, { life })
    faults.push(reply(429, 'rate_limited', { 'retry-after': '40' }))
    await renew()
    const open = new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 2000))
    expect(await Promise.race([closed, open])).toBe(code)
  }
)
