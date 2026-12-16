import { createHmac, generateKeyPairSync } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import {
  ConnectorHelloRequestSchema,
  WEBHOOK_ROUTES as routes,
  webhookRuleId
} from '@apimes-cloud/connector-contract'
import { Outbox, type Owner } from '../src/outbox.js'
import { GitHubApp } from '../src/github.js'
import { Webhooks } from '../src/webhooks.js'

const day = 86400000
const hello = (hookId: string) =>
  ConnectorHelloRequestSchema.parse({
    v: 1,
    contract: 1,
    hostName: 'test',
    runtime: 'desktop',
    platform: 'mac',
    orcaVersion: 'test',
    features: ['trigger', 'webhook'],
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
    triggers: [
      {
        id: 'merged',
        event: 'pr_merged',
        source: 'github',
        automationId: 'merged',
        botId: 'bot',
        graceMinutes: 10,
        in: ['github:10:20']
      },
      {
        id: webhookRuleId(hookId),
        automationId: 'hook',
        botId: 'bot',
        source: 'webhook',
        event: 'call',
        rev: 1,
        graceMinutes: 1
      }
    ]
  })

it('upgrades a version 1 database in place and keeps its rows', () => {
  const dir = mkdtempSync(join(tmpdir(), 'connector-'))
  const file = join(dir, 'outbox.sqlite')
  try {
    const old = new DatabaseSync(file)
    old.exec(`CREATE TABLE hosts(account TEXT,machine TEXT,rev INTEGER,first INTEGER,hello TEXT,PRIMARY KEY(account,machine));
 CREATE TABLE deliveries(account TEXT,machine TEXT,id TEXT,expires INTEGER,body TEXT,state TEXT DEFAULT 'queued',lease INTEGER DEFAULT 0,result TEXT,PRIMARY KEY(account,machine,id));
 INSERT INTO hosts VALUES('7','m',3,0,'{}');
 PRAGMA user_version=1;`)
    old.close()
    for (let i = 0; i < 2; i++) {
      const box = new Outbox(file, false)
      expect(box.db.prepare('PRAGMA user_version').get()?.user_version).toBe(2)
      expect(box.db.prepare('SELECT rev,plan_until,plan_at FROM hosts').all()).toEqual([
        { rev: 3, plan_until: null, plan_at: null }
      ])
      box.close()
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

it('drops inbound events for a lapsed account and purges its links after the retention days', async () => {
  const db = new Outbox(':memory:', false, { enforced: true, purgeDays: 30 })
  const secret = 'local test key'.repeat(4)
  const app = new GitHubApp(
    db,
    {
      appId: '123',
      slug: 'test-app',
      clientId: 'client',
      clientSecret: 'secret',
      secret,
      pem: generateKeyPairSync('rsa', { modulusLength: 2048 })
        .privateKey.export({ type: 'pkcs8', format: 'pem' })
        .toString(),
      origin: 'https://connector.apimes.com'
    },
    () => {}
  )
  const hooks = new Webhooks(db, 'https://example.org', Buffer.alloc(32), () => {})
  try {
    const a: Owner = ['7', 'host']
    const b: Owner = ['8', 'host']
    const hookSecret = `whsec_${Buffer.alloc(32).toString('base64')}`
    const hookIds = [a, b].map((owner) => {
      const minted = hooks.manage(owner, 'POST', routes.hooks, {
        v: 1,
        operationId: 'mint',
        automationId: 'hook',
        botId: 'bot'
      })[1] as { hookId: string }
      hooks.manage(owner, 'PUT', routes.secret(minted.hookId), {
        v: 1,
        adapter: 'standard',
        secret: hookSecret,
        operationId: 'set'
      })
      hooks.hello(owner, hello(minted.hookId))
      db.hello(owner, hello(minted.hookId))
      db.db
        .prepare('INSERT INTO gh_links VALUES(?,?,?,?)')
        .run(...owner, owner[0], `user${owner[0]}`)
      db.db
        .prepare('INSERT INTO gh_repos VALUES(?,?,?,?,?,?)')
        .run('10', '20', 'wtj-0527/apimes-studio', 'wtj-0527', ...owner)
      return minted.hookId
    })
    let n = 0
    const pull = async () => {
      const raw = Buffer.from(
        JSON.stringify({
          action: 'closed',
          installation: { id: 10 },
          repository: { id: 20, full_name: 'wtj-0527/apimes-studio' },
          number: ++n,
          sender: { login: 'wtj-0527', id: 7, type: 'User' },
          pull_request: { merged: true, title: 'Test', closed_at: '2026-12-01T01:00:00Z' }
        })
      )
      return (
        await app.receive(raw, {
          'x-github-event': 'pull_request',
          'x-github-delivery': `d${n}`,
          'x-hub-signature-256': `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`
        })
      )[1]
    }
    const call = (i: number) => {
      const hook = hookIds[i]!
      const { key } = hooks.manage([a, b][i]!, 'POST', routes.reveal(hook), { v: 1 })[1] as {
        key: string
      }
      const ts = String(Math.floor(Date.now() / 1000))
      const id = `c${++n}`
      const signature = `v1,${createHmac('sha256', Buffer.alloc(32)).update(`${id}.${ts}.{}`).digest('base64')}`
      return hooks.receive(
        hook,
        key,
        Buffer.from('{}'),
        { 'webhook-id': id, 'webhook-timestamp': ts, 'webhook-signature': signature },
        () => true
      )
    }
    const now = Date.now()
    db.plan(a, now - 1000, now - 60000)
    expect(await pull()).toEqual({ status: 'pr_merged', count: 1 })
    expect(call(0)).toEqual([409, { error: 'not_live' }])
    expect(call(1)[0]).toBe(200)
    db.plan(a, null, now - 120000)
    expect(call(0)[0]).toBe(409)
    db.plan(a, now + day, now)
    expect(await pull()).toEqual({ status: 'pr_merged', count: 2 })
    expect(call(0)[0]).toBe(200)
    db.plan(a, now - 30 * day + 1000, now + 1000)
    app.sweep(now)
    hooks.sweep(now)
    expect(db.db.prepare('SELECT account FROM gh_links').all()).toHaveLength(2)
    app.sweep(now + 1000)
    hooks.sweep(now + 1000)
    for (const table of ['gh_links', 'gh_repos', 'hooks', 'calls']) {
      expect(db.db.prepare(`SELECT DISTINCT account FROM ${table}`).all()).toEqual([
        { account: '8' }
      ])
    }
  } finally {
    db.close()
  }
})
