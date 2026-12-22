import { randomBytes, timingSafeEqual, createHash } from 'node:crypto'
import type { IncomingHttpHeaders } from 'node:http'
import {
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
import { LAPSED_ACCOUNTS, type Outbox, type Owner } from './outbox.js'

export type Hook = {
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
export type Reply = [number, unknown?]
const missing: Reply = [404, { error: 'not_found' }]
const day = 86400000
export class WebhookStore {
  constructor(
    protected outbox: Outbox,
    protected origin: string,
    protected key: Buffer,
    protected wake: (owner: Owner) => void
  ) {
    if (
      key.length !== 32 ||
      new URL(origin).origin !== origin ||
      !/^https:\/\/|^http:\/\/127\.0\.0\.1(:\d+)?$/.test(origin)
    ) {
      throw new Error('invalid webhook settings')
    }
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
  protected get db() {
    return this.outbox.db
  }
  sweep(now: number) {
    this.db.prepare('DELETE FROM calls WHERE at<=?').run(now - day)
    this.db.prepare('DELETE FROM operations WHERE at<=?').run(now - day)
    this.db.prepare("DELETE FROM hooks WHERE state='pending' AND created<=?").run(now - 3600000)
    const before = this.outbox.purgeBefore(now)
    if (before !== null) {
      this.db.prepare(`DELETE FROM calls WHERE account IN (${LAPSED_ACCOUNTS})`).run(before)
      const n = this.db
        .prepare(`DELETE FROM hooks WHERE account IN (${LAPSED_ACCOUNTS})`)
        .run(before)
      if (n.changes) {
        console.info('purged hooks', n.changes)
      }
    }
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
  protected credentials(h: Hook): Credentials {
    return JSON.parse(open(this.key, h.id, h.credentials))
  }
  protected view(h: Hook): WebhookView {
    const last = this.db
      .prepare('SELECT at,state,nonce FROM calls WHERE hook=? ORDER BY at DESC LIMIT 1')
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
            signatureValid: String(last.nonce).startsWith('signed:')
          }
        : null,
      pendingCalls: Number(
        this.db.prepare("SELECT count(*) n FROM calls WHERE hook=? AND state='queued'").get(h.id)?.n
      )
    }
  }
  receive(
    id: string,
    key: string,
    body: Buffer,
    headers: IncomingHttpHeaders,
    allow: (account: string) => boolean
  ): Reply {
    const hook = this.db.prepare('SELECT * FROM hooks WHERE id=?').get(id) as Hook | undefined
    if (!hook) {
      return missing
    }
    const creds = this.credentials(hook)
    if (
      Buffer.byteLength(key) !== creds.key.length ||
      !timingSafeEqual(Buffer.from(key), Buffer.from(creds.key))
    ) {
      return [401]
    }
    const now = Date.now()
    let nonce: string
    if (creds.secret !== undefined) {
      const id = verifyStandardWebhook(body, headers, creds.secret, now)
      if (!id) {
        this.outbox.metrics?.inc('invalid_signature_total')
        return [401]
      }
      nonce = `signed:${createHash('sha256').update(id).digest('hex')}`
    } else {
      const id = headers['webhook-id']
      nonce =
        typeof id === 'string' && id.trim()
          ? `id:${createHash('sha256').update(id).digest('hex')}`
          : `body:${createHash('sha256').update(body).digest('hex')}`
    }
    if (!allow(hook.account)) {
      this.outbox.metrics?.limit(hook.account)
      return [429]
    }
    return this.admit(hook, nonce, envelope(body, headers, creds.secret, now), false)
  }
  protected admit(h: Hook, nonce: string, e: WebhookEnvelope, sample: boolean): Reply {
    if (h.state !== 'live' || !h.rule || this.outbox.refuse(h.account, e.receivedAt)) {
      return [409, { error: 'not_live' }]
    }
    // Release only the fingerprint after the retry window, keeping the call and its run budget.
    if (nonce.startsWith('body:')) {
      this.db
        .prepare('UPDATE calls SET nonce=NULL WHERE hook=? AND nonce=? AND at<=?')
        .run(h.id, nonce, e.receivedAt - 60_000)
    }
    const prior = this.db.prepare('SELECT id FROM calls WHERE hook=? AND nonce=?').get(h.id, nonce)
    if (prior) {
      this.outbox.metrics?.inc('duplicates_total')
      return [200, { callId: prior.id, status: 'duplicate' }]
    }
    const owner: Owner = [h.account, h.machine]
    const rule: ConnectorWebhookTrigger = JSON.parse(h.rule)
    const call = { body: e.body.value, headers: e.headers }
    const status = sample || matchesWebhookCall(rule, call) ? 'queued' : 'ignored'
    const callId = `call_${randomBytes(10).toString('hex')}`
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
      if (this.outbox.enqueue(owner, delivery, now) !== 'queued') {
        return [429]
      }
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
    if (!sample) {
      this.outbox.usage?.add(h.account, 'webhook_calls')
    }
    return [200, { callId, status }]
  }
}
