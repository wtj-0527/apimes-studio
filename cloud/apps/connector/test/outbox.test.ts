import type { ConnectorHelloRequest, ConnectorDelivery } from '@apimes-cloud/connector-contract'
import { describe, it, expect, afterEach } from 'vitest'
import { Outbox } from '../src/outbox.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const hostHello: ConnectorHelloRequest = {
  v: 1,
  contract: 1,
  hostName: 'x',
  platform: 'x',
  runtime: 'desktop',
  orcaVersion: 'x',
  promptKinds: [],
  features: [],
  sources: []
}
const merged = (deliveryId: string): ConnectorDelivery => ({
  deliveryId,
  seq: 1,
  expiresAt: Date.now() + 1e5,
  conversation: { source: 'github', externalId: 'x' },
  kind: 'pr_event',
  event: {
    key: 'k',
    type: 'merged',
    ref: 'r',
    repo: { id: '1', fullName: 'x' },
    number: 1,
    headRef: 'x',
    headSha: '0'.repeat(40),
    occurredAt: Date.now()
  }
})
describe('outbox isolation and idempotency', () => {
  let d: string, o: Outbox
  afterEach(() => {
    o.close()
    rmSync(d, { recursive: true, force: true })
  })
  it('isolates accounts and deduplicates delivery ids', () => {
    d = mkdtempSync(join(tmpdir(), 'connector-'))
    o = new Outbox(join(d, 'x.db'))
    const a: [string, string] = ['a', 'm'],
      b: [string, string] = ['b', 'm']
    const ra = o.hello(a, hostHello),
      rb = o.hello(b, hostHello)
    const del = merged('d')
    expect(o.enqueue([...a], del, Date.now())).toBe('queued')
    expect(o.enqueue([...a], del, Date.now())).toBe('duplicate')
    expect(o.poll(b, rb, Date.now())?.deliveries).toHaveLength(0)
    expect(o.poll(a, ra, Date.now())?.deliveries).toHaveLength(1)
  })
  it('ends each hello once when a start offers other features, and loses or repeats no delivery', () => {
    d = mkdtempSync(join(tmpdir(), 'connector-'))
    const a: [string, string] = ['a', 'm']
    const start = (...features: string[]) => {
      o?.close()
      o = new Outbox(join(d, 'x.db'))
      if (features.length) {
        o.offers(features)
      }
    }
    const polled = (rev: number) => {
      const answer = o.poll(a, rev, Date.now())
      return answer && answer.deliveries.map(({ deliveryId }) => deliveryId)
    }
    const done = (rev: number, deliveryId: string) =>
      o.ack(
        a,
        { v: 1, helloRev: rev, acks: [{ deliveryId, step: 'done', result: { status: 'handled' } }] },
        Date.now()
      )
    // Said to a build that recorded nothing.
    o = new Outbox(join(d, 'x.db'))
    const first = o.hello(a, hostHello)
    o.enqueue(a, merged('taken'), Date.now())
    expect(polled(first)).toEqual(['taken'])
    start('old', 'new')
    o.enqueue(a, merged('meanwhile'), Date.now())
    expect(polled(first)).toBeNull()
    expect(done(first, 'taken')).toBe(false)
    const second = o.hello(a, hostHello)
    // The one still being handled isn't handed out twice.
    expect(polled(second)).toEqual(['meanwhile'])
    expect(done(second, 'taken')).toBe(true)
    expect(done(second, 'meanwhile')).toBe(true)
    start('new', 'old')
    expect(polled(second)).toEqual([])
    start('old')
    expect(polled(second)).toBeNull()
    const third = o.hello(a, hostHello)
    // Rolled back to the build that records nothing, then forward again.
    start()
    expect(polled(third)).toEqual([])
    const fourth = o.hello(a, hostHello)
    start('old')
    expect(polled(fourth)).toBeNull()
  })
})
