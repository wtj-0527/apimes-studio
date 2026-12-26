import { once } from 'node:events'
import type { ServerResponse } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import type { WebSocket } from 'ws'
import { expect, vi, type TestContext } from 'vitest'
import { credentials, relayFixture } from './desktop-relay.test-support.js'

export type Reply = (res: ServerResponse, spend: () => void) => void
export const reply =
  (status: number, error?: string, headers = {}): Reply =>
  (res) =>
    res.writeHead(status, headers).end(JSON.stringify({ error }))

export async function session(
  { onTestFinished }: TestContext,
  { life = '30s', side = 'device', legacy = false, watches = Array<Reply>() } = {}
) {
  const owner = await credentials()
  const faults: Reply[] = []
  const attempts: { ticket: string; at: number }[] = []
  const spent = new Set<string>()
  const watched: number[] = []
  const fixture = await relayFixture(owner, async (req, res) => {
    let body = ''
    for await (const data of req) {
      body += data
    }
    if (req.url === '/desktop-watch') {
      watched.push(performance.now())
      return watches.shift()?.(res, () => {})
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
  const { ws, requestId } = await fixture.open(
    await owner.ticket(side, '1', life),
    side === 'host',
    undefined,
    legacy
  )
  ws.on('message', (raw) => messages.push(JSON.parse(String(raw))))
  const closed = once(ws, 'close').then(([code]) => code as number)
  await vi.waitFor(() => expect(messages).toHaveLength(1), 7000)
  await delay(1600)
  async function renew(nonce = messages.at(-1)!.nonce, requestId = legacy ? '' : nonce) {
    const ticket = await owner.ticket(side)
    const signer = side === 'host' ? owner.host : undefined
    ws.send(
      JSON.stringify({ ...owner.proof(ticket, nonce, signer), requestId: requestId || undefined })
    )
    return { ticket, nonce }
  }
  return {
    ws: ws as WebSocket,
    requestId,
    grantId: owner.claims.grantId,
    watches,
    watched,
    faults,
    attempts,
    messages,
    closed,
    renew,
    prove: () => fixture.prove(ws)
  }
}
