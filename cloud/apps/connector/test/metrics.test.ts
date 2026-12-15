import { expect, it } from 'vitest'
import { Outbox, type Owner } from '../src/outbox.js'
it('counts a leased retry, a single final ack and only unacknowledged expiry without exposing tenants', () => {
  const box = new Outbox(':memory:', true)
  try {
    const owner: Owner = ['private-account', 'private-host']
    const rev = box.hello(owner, {
      v: 1,
      contract: 1,
      hostName: 'test',
      platform: 'test',
      runtime: 'desktop',
      orcaVersion: 'test',
      promptKinds: [],
      features: [],
      sources: []
    })
    for (const deliveryId of ['first', 'second']) {
      box.enqueue(
        owner,
        {
          deliveryId,
          seq: 1,
          expiresAt: 61000,
          kind: 'pr_event',
          conversation: { source: 'github', externalId: 'test' },
          event: {
            key: 'k',
            type: 'merged',
            ref: 'r',
            repo: { id: '1', fullName: 'test' },
            number: 1,
            headRef: 'test',
            headSha: '0'.repeat(40),
            occurredAt: 1000
          }
        },
        1000
      )
    }
    box.poll(owner, rev, 1000)
    box.poll(owner, rev, 31000)
    for (let i = 0; i < 2; i++) {
      box.ack(
        owner,
        {
          v: 1,
          helloRev: rev,
          acks: [{ deliveryId: 'first', step: 'done', result: { outcome: 'accepted' } }]
        },
        32000
      )
    }
    box.metrics?.limit(owner[0])
    const render = () => box.metrics?.render(box.db, 33000) ?? ''
    expect(render()).toContain('connector_oldest_seconds 32')
    expect(render()).not.toContain('private-account')
    box.sweep(62000)
    expect(render()).toContain('connector_ack_seconds_count 1')
    expect(render()).toContain('connector_ack_seconds_sum 31')
    expect(render()).toContain('connector_expired_total 1')
    expect(render()).toContain('connector_redelivered_total 2')
  } finally {
    box.close()
  }
})
