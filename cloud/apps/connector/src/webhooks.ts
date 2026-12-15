import { randomBytes, timingSafeEqual, createHash } from 'node:crypto'
import type { IncomingHttpHeaders } from 'node:http'
import {
  WEBHOOK_OPERATIONS as ops,
  WEBHOOK_ROUTE_ROOTS as roots,
  WEBHOOK_RUN_CAPS,
  ConnectorDeliverySchema,
  webhookRuleId,
  webhookActorId,
  webhookPath,
  matchesWebhookCall,
  webhookCallSubject,
  helloShowsHookRuleGone,
  type ConnectorHelloRequest,
  type ConnectorWebhookTrigger,
  type WebhookEnvelope,
  type WebhookView
} from '@apimes-cloud/connector-contract'
import { open, seal, envelope, verifyStandardWebhook } from './webhook-security.js'
import type { Outbox, Owner } from './outbox.js'

type Hook = {
  id: string
  account: string
  machine: string
  automation: string
  bot: string
  state: WebhookView['state']
  epoch: number
  generation: number
  credentials: Uint8Array
  rule: string | null
}
type Credentials = { key: string; secret?: string }
type Reply = [number, unknown?]
const missing: Reply = [404, { error: 'not_found' }]
const bad: Reply = [400, { error: 'invalid_request' }]
const day = 86400000
const newKey = () => 'orcawh_' + randomBytes(32).toString('base64url')
export class Webhooks {
  constructor(
    private outbox: Outbox,
    private origin: string,
    private key: Buffer,
    private wake: (owner: Owner) => void
  ) {
    if (
      key.length !== 32 ||
      new URL(origin).origin !== origin ||
      !/^https:\/\/|^http:\/\/127\.0\.0\.1(:\d+)?$/.test(origin)
    )
      throw new Error('invalid webhook settings')
    this.db.exec(`
CREATE TABLE IF NOT EXISTS webhook_key_check(id INTEGER PRIMARY KEY,value BLOB);
CREATE TABLE IF NOT EXISTS hooks(id TEXT PRIMARY KEY,account TEXT,machine TEXT,automation TEXT,bot TEXT,state TEXT,epoch INTEGER,generation INTEGER,credentials BLOB,rule TEXT,created INTEGER, UNIQUE(account,machine,automation));
CREATE TABLE IF NOT EXISTS calls(id TEXT PRIMARY KEY,hook TEXT,account TEXT,nonce TEXT,at INTEGER,state TEXT,sample INTEGER,envelope BLOB,run TEXT,started INTEGER,UNIQUE(hook,nonce));
CREATE INDEX IF NOT EXISTS hook_history ON calls(hook,at);
CREATE INDEX IF NOT EXISTS hook_pending ON calls(hook,state);
CREATE INDEX IF NOT EXISTS starts ON calls(account,started);
CREATE INDEX IF NOT EXISTS retention ON calls(at);
CREATE TABLE IF NOT EXISTS operations(account TEXT,machine TEXT,path TEXT,operation TEXT,at INTEGER,answer BLOB,PRIMARY KEY(account,machine,path,operation));
CREATE INDEX IF NOT EXISTS operation_expiry ON operations(at);
`)
    this.db
      .prepare('INSERT OR IGNORE INTO webhook_key_check VALUES(1,?)')
      .run(seal(key, 'key-check', 'ok'))
    open(
      key,
      'key-check',
      this.db.prepare('SELECT value FROM webhook_key_check WHERE id=1').get()?.value as Uint8Array
    )
  }
  private get db() {
    return this.outbox.db
  }
  sweep(now: number) {
    this.db.prepare('DELETE FROM calls WHERE at<=?').run(now - day)
    this.db.prepare('DELETE FROM operations WHERE at<=?').run(now - day)
    this.db.prepare("DELETE FROM hooks WHERE state='pending' AND created<=?").run(now - 3600000)
  }
  hello(owner: Owner, h: ConnectorHelloRequest) {
    for (const hook of this.db
      .prepare('SELECT * FROM hooks WHERE account=? AND machine=?')
      .all(...owner) as Hook[]) {
      const rule = h.triggers?.find((t) => t.id === webhookRuleId(hook.id))
      if (
        rule?.source === 'webhook' &&
        rule.botId === hook.bot &&
        rule.automationId === hook.automation &&
        h.features.includes('webhook') &&
        h.features.includes('trigger')
      ) {
        this.db
          .prepare(
            "UPDATE hooks SET rule=?,state=CASE WHEN state='paused' THEN state ELSE 'live' END WHERE id=?"
          )
          .run(JSON.stringify(rule), hook.id)
      } else if (rule || helloShowsHookRuleGone(h, hook.id)) {
        this.db
          .prepare(
            "UPDATE hooks SET rule=NULL,state=CASE WHEN state='live' THEN 'orphaned' ELSE state END WHERE id=?"
          )
          .run(hook.id)
      }
    }
  }
  private credentials(h: Hook): Credentials {
    return JSON.parse(open(this.key, h.id, h.credentials))
  }
  private view(h: Hook): WebhookView {
    const last = this.db
      .prepare('SELECT at,state FROM calls WHERE hook=? ORDER BY at DESC LIMIT 1')
      .get(h.id)
    return {
      hookId: h.id,
      automationId: h.automation,
      botId: h.bot,
      state: h.state,
      epoch: h.epoch,
      keyGeneration: h.generation,
      hostGen: 1,
      url: this.origin + webhookPath(h.id),
      adapter: this.credentials(h).secret ? 'standard' : null,
      previousKeyExpiresAt: null,
      lastCall: last
        ? {
            at: Number(last.at),
            state: last.state as NonNullable<WebhookView['lastCall']>['state'],
            signatureValid: true
          }
        : null,
      pendingCalls: Number(
        this.db.prepare("SELECT count(*) n FROM calls WHERE hook=? AND state='queued'").get(h.id)?.n
      )
    }
  }
  manage(owner: Owner, method: string, path: string, input: unknown): Reply {
    const url = new URL(path, 'http://localhost')
    const [, id = '', action = ''] = url.pathname.slice(roots.hooks.length).split('/')
    const now = Date.now()
    if (url.pathname.startsWith(roots.calls + '/')) {
      const [, callId, verb] = url.pathname.slice(roots.calls.length).split('/')
      if (!callId || url.pathname !== roots.calls + '/' + callId + '/' + verb) return missing
      const c = this.db
        .prepare(
          'SELECT c.* FROM calls c JOIN hooks h ON h.id=c.hook WHERE c.id=? AND h.account=? AND h.machine=? AND c.at>?'
        )
        .get(callId, ...owner, now - day)
      if (!c) return missing
      if (verb === 'envelope' && method === 'GET')
        return [200, JSON.parse(open(this.key, callId, c.envelope as Uint8Array))]
      if (verb !== 'start' || method !== 'POST') return missing
      const runId = ops.start.request.parse(input).runId ?? callId
      if (c.run)
        return c.run === runId
          ? [200, { started: true, runId }]
          : [409, { error: 'started_for_another_run', runId: c.run }]
      if (c.state !== 'queued') return [410, { error: 'settled' }]
      const counts = this.db
        .prepare('SELECT count(*) n,sum(hook=?) own FROM calls WHERE account=? AND started>?')
        .get(c.hook!, owner[0], now - 3600000)
      if (
        Number(counts?.n) >= WEBHOOK_RUN_CAPS.account ||
        Number(counts?.own) >= WEBHOOK_RUN_CAPS.hookDefault
      )
        return [200, { started: false, retryAt: now + 60000 }]
      this.db
        .prepare("UPDATE calls SET state='started',run=?,started=? WHERE id=?")
        .run(runId, now, callId)
      return [200, { started: true, runId }]
    }
    if (url.pathname !== roots.hooks + (id ? '/' + id : '') + (action ? '/' + action : ''))
      return missing
    if (!id && method === 'GET') {
      const hooks = this.db
        .prepare('SELECT * FROM hooks WHERE account=? AND machine=? AND bot=?')
        .all(...owner, url.searchParams.get('botId')) as Hook[]
      return [200, { hooks: hooks.map((h) => this.view(h)) }]
    }
    const get = (hookId: string) =>
      this.db
        .prepare('SELECT * FROM hooks WHERE account=? AND machine=? AND id=?')
        .get(...owner, hookId) as Hook | undefined
    if (!id && action) return missing
    const hook = get(id)
    if (id && !hook) return missing
    if (hook && method === 'GET') {
      if (!action) return [200, this.view(hook)]
      if (action === 'calls')
        return [
          200,
          {
            calls: this.db
              .prepare(
                "SELECT 'call' kind,id callId,at receivedAt,state,sample,run runId FROM calls WHERE hook=? ORDER BY at DESC LIMIT 100"
              )
              .all(id)
              .map((c) => ({
                ...c,
                sample: c.sample ? true : undefined,
                runId: c.runId ?? undefined
              }))
          }
        ]
    }
    if (hook && method === 'POST' && action === 'reveal') {
      ops.reveal.request.parse(input)
      return [200, { key: this.credentials(hook).key }]
    }
    const cancel = () => {
      this.db
        .prepare(
          "DELETE FROM deliveries WHERE account=? AND machine=? AND id IN (SELECT id FROM calls WHERE hook=? AND state='queued')"
        )
        .run(...owner, id)
      return Number(
        this.db
          .prepare("UPDATE calls SET state='cancelled' WHERE hook=? AND state='queued'")
          .run(id).changes
      )
    }
    if (hook && !action && method === 'DELETE') {
      cancel()
      this.db.prepare('DELETE FROM hooks WHERE id=?').run(id)
      return [204]
    }
    const op = !hook
      ? ops.mint
      : action === 'state'
        ? ops.setState
        : action === 'rotate'
          ? ops.rotate
          : action === 'secret'
            ? ops.setSecret
            : action === 'sample'
              ? ops.sample
              : null
    if (!op || method !== op.method) return missing
    const operation = op.request.parse(input)
    const args = [...owner, url.pathname, operation.operationId] as const
    const aad = JSON.stringify(args)
    const prior = this.db
      .prepare(
        'SELECT answer FROM operations WHERE account=? AND machine=? AND path=? AND operation=?'
      )
      .get(...args)
    if (prior) return JSON.parse(open(this.key, aad, prior.answer as Uint8Array))
    const save = (value: unknown): Reply => {
      const reply: Reply = [200, value]
      this.db
        .prepare('INSERT INTO operations VALUES(?,?,?,?,?,?)')
        .run(...args, now, seal(this.key, aad, JSON.stringify(reply)))
      return reply
    }
    if (!hook) {
      const data = ops.mint.request.parse(input)
      if (
        this.db
          .prepare('SELECT 1 FROM hooks WHERE account=? AND machine=? AND automation=?')
          .get(...owner, data.automationId)
      )
        return [409, { error: 'automation_has_webhook' }]
      const count = this.db
        .prepare('SELECT count(*) n,sum(machine=?) own FROM hooks WHERE account=?')
        .get(owner[1], owner[0])
      if (Number(count?.n) >= 100) return [429, { error: 'account_webhook_cap' }]
      if (Number(count?.own) >= 50) return [429, { error: 'host_webhook_cap' }]
      const hookId = 'wh_' + randomBytes(8).toString('hex')
      this.db
        .prepare("INSERT INTO hooks VALUES(?,?,?,?,?,'pending',1,1,?,NULL,?)")
        .run(
          hookId,
          ...owner,
          data.automationId,
          data.botId,
          seal(this.key, hookId, JSON.stringify({ key: newKey() })),
          now
        )
      return save(this.view(get(hookId)!))
    }
    if (!hook) return missing
    if (action === 'state') {
      const data = ops.setState.request.parse(input)
      if (data.state === 'paused') cancel()
      this.db
        .prepare('UPDATE hooks SET state=?,epoch=epoch+? WHERE id=?')
        .run(data.state, data.state === 'paused' ? 1 : 0, id)
      return save(this.view(get(id)!))
    }
    const creds = this.credentials(hook)
    if (action === 'rotate') {
      const data = ops.rotate.request.parse(input)
      const cancelledCalls = data.stopNow ? cancel() : 0
      this.db
        .prepare('UPDATE hooks SET credentials=?,generation=generation+1,epoch=epoch+? WHERE id=?')
        .run(
          seal(this.key, id, JSON.stringify({ ...creds, key: newKey() })),
          data.stopNow ? 1 : 0,
          id
        )
      return save({ cancelledCalls })
    }
    if (action === 'secret') {
      const data = ops.setSecret.request.parse(input)
      if (data.adapter !== 'standard' || Boolean(data.generate) === Boolean(data.secret)) return bad
      const secret = data.secret ?? 'whsec_' + randomBytes(32).toString('base64')
      if (
        !/^whsec_[a-zA-Z0-9+/]{22,}={0,2}$/.test(secret) ||
        Buffer.from(secret.slice(6), 'base64').toString('base64') !== secret.slice(6)
      )
        return bad
      this.db
        .prepare('UPDATE hooks SET credentials=? WHERE id=?')
        .run(seal(this.key, id, JSON.stringify({ ...creds, secret })), id)
      return save(data.generate ? { secret } : {})
    }
    const [status, value] = this.admit(
      hook,
      'sample:' + operation.operationId,
      {
        receivedAt: now,
        headers: {},
        contentType: 'application/json',
        body: { kind: 'json', value: { sample: true } },
        truncated: false
      },
      true
    )
    return status === 200 ? save(value) : [status, value]
  }
  receive(
    id: string,
    key: string,
    body: Buffer,
    headers: IncomingHttpHeaders,
    allow: (account: string) => boolean
  ): Reply {
    const hook = this.db.prepare('SELECT * FROM hooks WHERE id=?').get(id) as Hook | undefined
    if (!hook) return missing
    const creds = this.credentials(hook)
    if (
      !creds.secret ||
      Buffer.byteLength(key) !== creds.key.length ||
      !timingSafeEqual(Buffer.from(key), Buffer.from(creds.key))
    )
      return [401]
    const now = Date.now()
    const nonce = verifyStandardWebhook(body, headers, creds.secret, now)
    if (!nonce) return [401]
    if (!allow(hook.account)) return [429]
    return this.admit(
      hook,
      'signed:' + createHash('sha256').update(nonce).digest('hex'),
      envelope(body, headers, creds.secret, now),
      false
    )
  }
  private admit(h: Hook, nonce: string, e: WebhookEnvelope, sample: boolean): Reply {
    if (h.state !== 'live' || !h.rule) return [409, { error: 'not_live' }]
    const prior = this.db.prepare('SELECT id FROM calls WHERE hook=? AND nonce=?').get(h.id, nonce)
    if (prior) return [200, { callId: prior.id, status: 'duplicate' }]
    const owner: Owner = [h.account, h.machine]
    const rule: ConnectorWebhookTrigger = JSON.parse(h.rule)
    const call = { body: e.body.value, headers: e.headers }
    const status = sample || matchesWebhookCall(rule, call) ? 'queued' : 'ignored'
    const callId = 'call_' + randomBytes(10).toString('hex')
    const now = e.receivedAt
    if (status === 'queued') {
      const delivery = ConnectorDeliverySchema.parse({
        deliveryId: callId,
        seq: now,
        expiresAt: now + day,
        conversation: { source: 'webhook', externalId: callId },
        kind: 'trigger',
        automationId: h.automation,
        triggerId: rule.id,
        botId: h.bot,
        event: {
          key: callId,
          actorId: webhookActorId(h.id),
          subject: webhookCallSubject(rule, call),
          occurredAt: now,
          webhook: { callId, epoch: h.epoch, hostGen: 1, sample: sample || undefined }
        }
      })
      if (this.outbox.enqueue(owner, delivery, now) !== 'queued') return [429]
      this.wake(owner)
    }
    this.db
      .prepare('INSERT INTO calls VALUES(?,?,?,?,?,?,?,?,NULL,NULL)')
      .run(
        callId,
        h.id,
        h.account,
        nonce,
        now,
        status,
        Number(sample),
        seal(this.key, callId, JSON.stringify(e))
      )
    return [200, { callId, status }]
  }
}
