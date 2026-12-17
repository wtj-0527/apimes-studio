import { expect, it } from 'vitest'
import type { ConnectorDelivery, ConnectorHelloRequest } from '@apimes-cloud/connector-contract'
import { Outbox, type Owner } from '../src/outbox.js'
import { UsageReporter, type UsageReport } from '../src/usage-report.js'

it('reports per-account usage and retries a report under the same id until it settles or ages out', async () => {
  const db = new Outbox(':memory:', false, { enforced: true, purgeDays: 0 }, true)
  const t0 = 1_800_000_000_000
  const a: Owner = ['7', 'm']
  const hello = {
    v: 1,
    contract: 1,
    hostName: 'x',
    platform: 'x',
    runtime: 'desktop',
    orcaVersion: 'x',
    promptKinds: [],
    features: [],
    sources: []
  } as ConnectorHelloRequest
  db.plan(a, t0 + 60000, t0)
  const rev = db.hello(a, hello)
  db.hello(['8', 'm'], hello)
  const delivery = (id: string, expiresAt: number) =>
    ({
      deliveryId: id,
      seq: 1,
      expiresAt,
      kind: 'trigger',
      conversation: { source: 'webhook', externalId: id },
      automationId: 'x',
      triggerId: 'x',
      botId: 'x',
      event: { key: id, actorId: 'x', subject: 'x', occurredAt: t0 }
    }) as ConnectorDelivery
  expect(db.enqueue(a, delivery('done', t0 + 60000), t0)).toBe('queued')
  expect(db.enqueue(a, delivery('late', t0 + 1000), t0)).toBe('queued')
  db.poll(a, rev, t0)
  db.ack(
    a,
    {
      v: 1,
      helloRev: rev,
      acks: [{ deliveryId: 'done', step: 'done', result: { kind: 'ok' } }]
    } as never,
    t0
  )
  db.sweep(t0 + 2000)
  db.plan(['8', 'm'], t0 - 1, t0)
  expect(db.refuse('8', t0)).toBe(true)
  db.usage?.seen('7', 'm', t0)
  db.usage?.seen('7', 'other', t0 - 200000)

  const statuses = [503, 0, 200, 400, 200]
  const sent: UsageReport[] = []
  const reporter = new UsageReporter(
    db,
    'https://example.org/report',
    'secret',
    async (_url, init) => {
      sent.push(JSON.parse(String(init?.body)))
      const status = statuses.shift()!
      if (!status) {
        throw new Error('offline')
      }
      return new Response(null, { status })
    },
    t0 - 60000
  )
  reporter.collect(t0 + 3000)
  const zero = { github_events: 0, webhook_calls: 0, github_repos: 0, webhooks: 0 }
  expect(reporter.queue).toEqual([
    {
      report_id: expect.any(String),
      period_start: t0 - 60000,
      period_end: t0 + 3000,
      accounts: [
        { ...zero, user_id: '7', hosts: 1, delivered: 1, expired: 1, refused_plan: 0 },
        { ...zero, user_id: '8', hosts: 0, delivered: 0, expired: 0, refused_plan: 1 }
      ]
    }
  ])
  expect(await reporter.flush(t0)).toBe(5000)
  expect(await reporter.flush(t0)).toBe(10000)
  db.usage?.add('7', 'webhook_calls')
  reporter.collect(t0 + 63000)
  expect(await reporter.flush(t0)).toBeNull()
  expect(new Set(sent.slice(0, 3).map((r) => r.report_id))).toEqual(new Set([sent[0]!.report_id]))
  expect(sent[3]!.report_id).not.toBe(sent[0]!.report_id)
  expect(sent[3]).toMatchObject({
    period_start: t0 + 3000,
    accounts: [{ user_id: '7', webhook_calls: 1, hosts: 1 }]
  })
  expect(reporter.queue).toEqual([])
  db.usage?.add('7', 'webhook_calls')
  reporter.collect(t0 + 123000)
  expect(await reporter.flush(t0 + 123000 + 60 * 60000)).toBeNull()
  expect(sent).toHaveLength(4)
  db.close()
})
