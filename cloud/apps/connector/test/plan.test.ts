import { createHmac, generateKeyPairSync } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import {
  CONNECTOR_PATHS,
  ConnectorHelloRequestSchema,
  WEBHOOK_ROUTES as routes,
  webhookRuleId
} from '@apimes-cloud/connector-contract'
import { once } from 'node:events'
import { generateKeyPair, SignJWT } from 'jose'
import { connector } from '../src/server.js'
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
      const box = new Outbox(file, false, { enforced: true, purgeDays: 30 })
      expect(box.refuse('7', Date.now())).toBe(true)
      expect(box.db.prepare('PRAGMA user_version').get()?.user_version).toBe(4)
      expect(box.db.prepare('SELECT rev,plan_until,plan_at FROM hosts').all()).toEqual([
        { rev: 3, plan_until: null, plan_at: null }
      ])
      box.close()
    }
    // One copy, from before the upgrade: what an older build is rolled back to.
    const copies = readdirSync(dir).filter((name) => name.endsWith('.bak'))
    expect(copies).toHaveLength(1)
    const copy = new DatabaseSync(join(dir, copies[0]!))
    expect(copy.prepare('PRAGMA user_version').get()?.user_version).toBe(1)
    expect(copy.prepare('SELECT rev FROM hosts').all()).toEqual([{ rev: 3 }])
    copy.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

it('keeps one copy however often an upgrade fails, and the database as it was', () => {
  const dir = mkdtempSync(join(tmpdir(), 'connector-'))
  const file = join(dir, 'outbox.sqlite')
  try {
    const old = new DatabaseSync(file)
    old.exec('CREATE TABLE plans(account TEXT); PRAGMA user_version=2;')
    old.close()
    for (let i = 0; i < 3; i++) {
      expect(() => new Outbox(file)).toThrow()
    }
    expect(readdirSync(dir).filter((name) => name.endsWith('.bak'))).toHaveLength(1)
    const db = new DatabaseSync(file)
    expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(2)
    db.close()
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
    const other: Owner = ['7', 'other']
    const hookIds = [a, b, other].map((owner) => {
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
    db.plan(b, now + day, now)
    db.plan(a, now - 1000, now - 60000)
    expect(await pull()).toEqual({ status: 'pr_merged', count: 1 })
    expect(call(0)).toEqual([409, { error: 'not_live' }])
    expect(call(1)[0]).toBe(200)
    db.plan(a, null, now - 120000)
    expect(call(0)[0]).toBe(409)
    db.plan(other, now + day, now)
    expect(await pull()).toEqual({ status: 'pr_merged', count: 3 })
    for (const owner of [a, other]) {
      expect(db.poll(owner, 1, Date.now())?.deliveries).toHaveLength(1)
      expect(db.poll(owner, 1, Date.now())?.deliveries).toHaveLength(0)
    }
    expect(db.poll(b, 1, Date.now(), false)?.deliveries).toHaveLength(2)
    expect(db.poll(a, 1, now + day)).toBeNull()
    expect(call(0)[0]).toBe(200)
    db.plan(a, now - 30 * day + 1000, now + 1000)
    app.sweep(now)
    hooks.sweep(now)
    expect(db.db.prepare('SELECT account FROM gh_links').all()).toHaveLength(3)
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

it('requires a signed live plan on every host route and rejects stale tokens after lapse', async () => {
  const db = new Outbox(':memory:', false, { enforced: true, purgeDays: 0 })
  const keys = await generateKeyPair('ES256')
  const server = connector(db, 'issuer', async () => keys.publicKey)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const addr = server.address()
    if (!addr || typeof addr === 'string') {
      throw new Error('missing listener')
    }
    const now = Math.floor(Date.now() / 1000)
    const token = (iat: number, plan_until?: number) =>
      new SignJWT({
        purpose: 'connector-host',
        mid: '00000000-0000-4000-8000-000000000001',
        plan_until
      })
        .setProtectedHeader({ alg: 'ES256' })
        .setIssuer('issuer')
        .setAudience('apimes-connector')
        .setSubject('7')
        .setIssuedAt(iat)
        .setExpirationTime(iat + 300)
        .sign(keys.privateKey)
    const request = async (path: string, jwt: string) => {
      const response = await fetch(`http://127.0.0.1:${addr.port}${path}`, {
        method: path === CONNECTOR_PATHS.hello ? 'PUT' : 'POST',
        headers: { authorization: `Bearer ${jwt}` },
        body: JSON.stringify(hello('hook'))
      })
      await response.text()
      return response.status
    }
    const missing = await token(now - 4)
    const live = await token(now - 3, Date.now() + day)
    const expired = await token(now - 2, now * 1000)
    for (const path of [
      CONNECTOR_PATHS.hello,
      CONNECTOR_PATHS.poll,
      CONNECTOR_PATHS.acks,
      CONNECTOR_PATHS.actions,
      routes.hooks,
      `${CONNECTOR_PATHS.github}/connect`
    ]) {
      expect(await request(path, missing)).toBe(403)
    }
    expect(await request(CONNECTOR_PATHS.hello, live)).toBe(200)
    expect(await request(CONNECTOR_PATHS.hello, expired)).toBe(403)
    expect(await request(CONNECTOR_PATHS.hello, live)).toBe(403)
    expect(await request(CONNECTOR_PATHS.hello, await token(now, Date.now() + day))).toBe(200)
    expect(await request(CONNECTOR_PATHS.hello, expired)).toBe(403)
    expect(db.refuse('7', Date.now())).toBe(false)
  } finally {
    server.close()
    db.close()
  }
})

it('migrates the latest signed account expiry conservatively across legacy machines', () => {
  const dir = mkdtempSync(join(tmpdir(), 'connector-'))
  const file = join(dir, 'outbox.sqlite')
  try {
    const old = new DatabaseSync(file)
    old.exec(`CREATE TABLE hosts(account TEXT,machine TEXT,plan_until INTEGER,plan_at INTEGER);
 CREATE TABLE deliveries(account TEXT,machine TEXT,queued_at INTEGER);
 INSERT INTO hosts VALUES('7','a',9000,1),('7','b',NULL,2),('8','a',5000,2),('8','b',7000,2);
 PRAGMA user_version=2;`)
    old.close()
    const box = new Outbox(file, false, { enforced: true, purgeDays: 0 })
    try {
      expect(box.refuse('7', 4000)).toBe(true)
      expect(box.refuse('8', 4000)).toBe(false)
      expect(box.refuse('8', 5000)).toBe(true)
      box.plan(['7', 'a'], 9000, 3)
      expect(box.refuse('7', 4000)).toBe(false)
    } finally {
      box.close()
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
