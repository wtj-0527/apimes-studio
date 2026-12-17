import { createHmac } from 'node:crypto'
import { expect, it } from 'vitest'
import { createLocalJWKSet } from 'jose'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { verifyStandardWebhook } from '../src/webhook-security.js'
import { Outbox, type Owner } from '../src/outbox.js'
import { Webhooks } from '../src/webhooks.js'
import { connector } from '../src/server.js'
import {
  WEBHOOK_ROUTES as routes,
  webhookRuleId,
  ConnectorHelloRequestSchema
} from '@apimes-cloud/connector-contract'

const secret = `whsec_${Buffer.alloc(32).toString('base64')}`
it('authenticates the id, time and exact body bytes', () => {
  const h = {
    'webhook-id': 'd1',
    'webhook-timestamp': '1700000000',
    'webhook-signature': 'v1,E4a3muIHyUmvuOdt0w+VCEdIPYvpFqdR/Rx0Lzgetqg='
  }
  const now = 1700000000000
  expect(verifyStandardWebhook(Buffer.from('{}'), h, secret, now)).toBe('d1')
  expect(verifyStandardWebhook(Buffer.from('{ }'), h, secret, now)).toBeNull()
  expect(
    verifyStandardWebhook(Buffer.from('{}'), { ...h, 'webhook-id': 'd2' }, secret, now)
  ).toBeNull()
  expect(verifyStandardWebhook(Buffer.from('{}'), h, secret, now + 301000)).toBeNull()
})
it('scopes a scrubbed call and its single start grant to its host and throttles authenticated replays', async () => {
  const box = new Outbox(':memory:')
  const config = { origin: 'https://example.org', key: Buffer.alloc(32) }
  const service = connector(box, 'test', createLocalJWKSet({ keys: [] }), config)
  service.listen(0, '127.0.0.1')
  await once(service, 'listening')
  try {
    const api = new Webhooks(box, config.origin, config.key, () => {})
    const a: Owner = ['7', 'm']
    const request = { v: 1, operationId: 'mint', automationId: 'automation', botId: 'bot' }
    const { hookId } = api.manage(a, 'POST', routes.hooks, request)[1] as { hookId: string }
    const { key } = api.manage(a, 'POST', routes.reveal(hookId), { v: 1 })[1] as { key: string }
    api.manage(a, 'PUT', routes.secret(hookId), {
      v: 1,
      adapter: 'standard',
      secret,
      operationId: 'set'
    })
    const hello = ConnectorHelloRequestSchema.parse({
      v: 1,
      contract: 1,
      hostName: 'x',
      platform: 'x',
      runtime: 'desktop',
      orcaVersion: 'x',
      promptKinds: [],
      sources: [],
      features: ['trigger', 'webhook'],
      triggers: [
        {
          id: webhookRuleId(hookId),
          automationId: 'automation',
          botId: 'bot',
          source: 'webhook',
          event: 'call',
          rev: 1,
          graceMinutes: 1
        }
      ]
    })
    api.hello(a, hello)
    const rev = box.hello(a, hello)
    const body = JSON.stringify({ url: `https://example.org/hooks/${hookId}/${key}` })
    const ts = String(Math.floor(Date.now() / 1000))
    const signature = `v1,${createHmac('sha256', Buffer.alloc(32))
      .update(`one.${ts}.${body}`)
      .digest('base64')}`
    const post = () =>
      fetch(`http://127.0.0.1:${(service.address() as AddressInfo).port}/hooks/${hookId}`, {
        method: 'POST',
        body,
        headers: {
          authorization: `Bearer ${key}`,
          'content-type': 'application/json',
          'webhook-id': 'one',
          'webhook-timestamp': ts,
          'webhook-signature': signature
        }
      })
    const first = (await (await post()).json()) as { callId: string; status: string }
    expect(first.status).toBe('queued')
    expect(await (await post()).json()).toEqual({ callId: first.callId, status: 'duplicate' })
    expect(box.poll(a, rev, Date.now())?.deliveries).toHaveLength(1)
    for (const other of [
      ['8', 'm'],
      ['7', 'other']
    ] as Owner[]) {
      for (const path of [
        routes.hook(hookId),
        routes.calls(hookId),
        routes.envelope(first.callId)
      ]) {
        expect(api.manage(other, 'GET', path, null)[0]).toBe(404)
      }
      expect(api.manage(other, 'GET', `${routes.hooks}?botId=bot`, null)[1]).toEqual({ hooks: [] })
    }
    const stored = JSON.stringify(api.manage(a, 'GET', routes.envelope(first.callId), null)[1])
    expect(stored).toContain('[redacted webhook key]')
    for (const value of [key, signature, 'authorization', 'webhook-signature']) {
      expect(stored).not.toContain(value)
    }
    const start = (runId: string) =>
      api.manage(a, 'POST', routes.start(first.callId), { v: 1, runId })
    expect(start('run')).toEqual([200, { started: true, runId: 'run' }])
    expect(start('run')[0]).toBe(200)
    expect(start('other')[0]).toBe(409)
    for (let i = 2; i < 60; i++) {
      expect((await post()).status).toBe(200)
    }
    expect((await post()).status).toBe(429)
  } finally {
    service.close()
    box.close()
  }
})
