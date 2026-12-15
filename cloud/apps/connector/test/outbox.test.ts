import type { ConnectorHelloRequest, ConnectorDelivery } from '@apimes-cloud/connector-contract'
import { describe, it, expect, afterEach } from 'vitest'
import { Outbox } from '../src/outbox.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
    const h: ConnectorHelloRequest = {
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
    const ra = o.hello(a, h),
      rb = o.hello(b, h)
    const del: ConnectorDelivery = {
      deliveryId: 'd',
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
    }
    expect(o.enqueue([...a], del, Date.now())).toBe('queued')
    expect(o.enqueue([...a], del, Date.now())).toBe('duplicate')
    expect(o.poll(b, rb, Date.now())?.deliveries).toHaveLength(0)
    expect(o.poll(a, ra, Date.now())?.deliveries).toHaveLength(1)
  })
})
