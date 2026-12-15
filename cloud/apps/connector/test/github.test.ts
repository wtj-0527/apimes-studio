import { createHmac, generateKeyPairSync } from 'node:crypto'
import { expect, it } from 'vitest'
import { ConnectorHelloRequestSchema } from '@apimes-cloud/connector-contract'
import { Outbox, type Owner } from '../src/outbox.js'
import { GitHubApp } from '../src/github.js'
import { root } from '../src/github-auth.js'

it('binds a single-use grant and signed PR deliveries to the authorized host and repository', async () => {
  const db = new Outbox(':memory:')
  const repository = { id: 20, full_name: 'wtj-0527/apimes-studio' }
  const account = { login: 'wtj-0527', id: 7 }
  const secret = 'local test key'.repeat(4)
  const previous = { secret: crypto.randomUUID(), until: Date.now() + 60000 }
  const app = new GitHubApp(
    db,
    {
      appId: '123',
      slug: 'test-app',
      clientId: 'client',
      clientSecret: 'secret',
      secret,
      previous,
      pem: generateKeyPairSync('rsa', { modulusLength: 2048 })
        .privateKey.export({ type: 'pkcs8', format: 'pem' })
        .toString(),
      origin: 'https://connector.apimes.com',
      request: async (url) => {
        switch (new URL(String(url)).pathname) {
          case '/login/oauth/access_token':
            return Response.json({ access_token: 'test' })
          case '/app/installations/10':
            return Response.json({ id: 10, app_id: 123, suspended_at: null, account })
          case '/user':
            return Response.json(account)
          case '/user/installations/10/repositories':
            return Response.json({ total_count: 1, repositories: [repository] })
          default:
            throw new Error('Unexpected GitHub request')
        }
      }
    },
    () => {}
  )
  try {
    const a: Owner = ['7', 'host']
    const others: Owner[] = [
      ['8', 'host'],
      ['7', 'other']
    ]
    const manage = (owner: Owner, path: string, data?: object) =>
      db.transaction(() =>
        app.manage(owner, data ? 'POST' : 'GET', new URL(root + path, 'https://localhost'), data)
      )
    const start = manage(a, '/connect', { v: 1 })[1] as { authorizeUrl: string }
    const query = new URL(start.authorizeUrl).searchParams
    query.set('installation_id', '10')
    query.set('code', 'abc')
    const callback = await app.callback(query)
    const redeem = { v: 1, result: new URL(String(callback)).searchParams.get('t') }
    for (const other of others) {
      expect(manage(other, '/connect/redeem', redeem)[0]).toBe(409)
    }
    expect(manage(a, '/connect/redeem', redeem)[0]).toBe(200)
    expect(manage(a, '/connect/redeem', redeem)[0]).toBe(409)
    const hello = ConnectorHelloRequestSchema.parse({
      v: 1,
      contract: 1,
      hostName: 'test',
      runtime: 'desktop',
      platform: 'mac',
      orcaVersion: 'test',
      features: ['trigger'],
      sources: ['github'],
      promptKinds: [],
      bots: [
        {
          id: 'bot',
          agent: 'test',
          name: 'Bot',
          members: [],
          paused: false,
          sharedAppWorkspaces: [{ source: 'github', workspaceId: '10', members: [] }]
        }
      ],
      triggers: ['pr_closed', 'pr_merged'].map((event) => ({
        id: event,
        event,
        source: 'github',
        automationId: event,
        botId: 'bot',
        graceMinutes: 10,
        in: ['github:10:20']
      }))
    })
    for (const owner of [a, ...others]) {
      db.hello(owner, hello)
    }
    const send = (id: string, payload: object, event = 'pull_request', key = secret) => {
      const raw = Buffer.from(JSON.stringify(payload))
      return app.receive(raw, {
        'x-github-event': event,
        'x-github-delivery': id,
        'x-hub-signature-256': `sha256=${createHmac('sha256', key).update(raw).digest('hex')}`
      })
    }
    const payload = {
      action: 'closed',
      installation: { id: 10 },
      repository,
      number: 9,
      sender: { ...account, type: 'User' },
      pull_request: { merged: true, title: 'Test', closed_at: '2026-12-01T01:00:00Z' }
    }
    expect(send('ping', payload, 'ping', previous.secret)[0]).toBe(202)
    previous.until = 0
    expect(send('ping', payload, 'ping', previous.secret)[0]).toBe(401)
    expect(send('one', payload, 'pull_request', 'wrong')[0]).toBe(401)
    expect(send('other', { ...payload, repository: { ...repository, id: 21 } })[1]).toMatchObject({
      count: 0
    })
    expect(send('one', payload)[1]).toEqual({ status: 'pr_merged', count: 1 })
    expect(send('one', payload)[1]).toEqual({ status: 'duplicate' })
    expect(
      send('two', { ...payload, pull_request: { ...payload.pull_request, merged: false } })[1]
    ).toEqual({ status: 'pr_closed', count: 1 })
    expect(
      db.poll(a, 1, Date.now())?.deliveries.map((d) => d.kind === 'trigger' && d.automationId)
    ).toEqual(['pr_merged', 'pr_closed'])
    for (const other of others) {
      expect(db.poll(other, 1, Date.now())?.deliveries).toEqual([])
      expect(manage(other, '/state')[1]).toMatchObject({ account: null, installations: [] })
    }
    send('delete', { action: 'deleted', installation: { id: 10 } }, 'installation')
    expect(manage(a, '/state')[1]).toMatchObject({ installations: [] })
    expect(send('after', payload)[1]).toMatchObject({ count: 0 })
  } finally {
    db.close()
  }
})
