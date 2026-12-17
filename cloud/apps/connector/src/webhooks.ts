import { randomBytes } from 'node:crypto'
import {
  WEBHOOK_KEY_PREFIX,
  WEBHOOK_OPERATIONS as ops,
  WEBHOOK_ROUTE_ROOTS as roots,
  WEBHOOK_RUN_CAPS
} from '@apimes-cloud/connector-contract'
import { open, seal } from './webhook-security.js'
import type { Owner } from './outbox.js'
import { WebhookStore, type Hook, type Reply } from './webhook-store.js'
const missing: Reply = [404, { error: 'not_found' }]
const bad: Reply = [400, { error: 'invalid_request' }]
const day = 86400000
const newKey = () => `${WEBHOOK_KEY_PREFIX}${randomBytes(32).toString('base64url')}`
export class Webhooks extends WebhookStore {
  manage(owner: Owner, method: string, path: string, input: unknown): Reply {
    const url = new URL(path, 'http://localhost')
    const [, id = '', action = ''] = url.pathname.slice(roots.hooks.length).split('/')
    const now = Date.now()
    if (url.pathname.startsWith(`${roots.calls}/`)) {
      const [, callId, verb] = url.pathname.slice(roots.calls.length).split('/')
      if (!callId || url.pathname !== `${roots.calls}/${callId}/${verb}`) {
        return missing
      }
      const c = this.db
        .prepare(
          'SELECT c.* FROM calls c JOIN hooks h ON h.id=c.hook WHERE c.id=? AND h.account=? AND h.machine=? AND c.at>?'
        )
        .get(callId, ...owner, now - day)
      if (!c) {
        return missing
      }
      if (verb === 'envelope' && method === 'GET') {
        return [200, JSON.parse(open(this.key, callId, c.envelope as Uint8Array))]
      }
      if (verb !== 'start' || method !== 'POST') {
        return missing
      }
      const runId = ops.start.request.parse(input).runId ?? callId
      if (c.run) {
        return c.run === runId
          ? [200, { started: true, runId }]
          : [409, { error: 'started_for_another_run', runId: c.run }]
      }
      if (c.state !== 'queued') {
        return [410, { error: 'settled' }]
      }
      const counts = this.db
        .prepare('SELECT count(*) n,sum(hook=?) own FROM calls WHERE account=? AND started>?')
        .get(c.hook!, owner[0], now - 3600000)
      if (
        Number(counts?.n) >= WEBHOOK_RUN_CAPS.account ||
        Number(counts?.own) >= WEBHOOK_RUN_CAPS.hookDefault
      ) {
        return [200, { started: false, retryAt: now + 60000 }]
      }
      this.db
        .prepare("UPDATE calls SET state='started',run=?,started=? WHERE id=?")
        .run(runId, now, callId)
      return [200, { started: true, runId }]
    }
    if (url.pathname !== roots.hooks + (id ? `/${id}` : '') + (action ? `/${action}` : '')) {
      return missing
    }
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
    if (!id && action) {
      return missing
    }
    const hook = get(id)
    if (id && !hook) {
      return missing
    }
    if (hook && method === 'GET') {
      if (!action) {
        return [200, this.view(hook)]
      }
      if (action === 'calls') {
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
    if (!op || method !== op.method) {
      return missing
    }
    const operation = op.request.parse(input)
    const args = [...owner, url.pathname, operation.operationId] as const
    const aad = JSON.stringify(args)
    const prior = this.db
      .prepare(
        'SELECT answer FROM operations WHERE account=? AND machine=? AND path=? AND operation=?'
      )
      .get(...args)
    if (prior) {
      return JSON.parse(open(this.key, aad, prior.answer as Uint8Array))
    }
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
      ) {
        return [409, { error: 'automation_has_webhook' }]
      }
      const count = this.db
        .prepare('SELECT count(*) n,sum(machine=?) own FROM hooks WHERE account=?')
        .get(owner[1], owner[0])
      if (Number(count?.n) >= 100) {
        return [429, { error: 'account_webhook_cap' }]
      }
      if (Number(count?.own) >= 50) {
        return [429, { error: 'host_webhook_cap' }]
      }
      const hookId = `wh_${randomBytes(8).toString('hex')}`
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
    if (!hook) {
      return missing
    }
    if (action === 'state') {
      const data = ops.setState.request.parse(input)
      if (data.state === 'paused') {
        cancel()
      }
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
      if (data.adapter !== 'standard' || Boolean(data.generate) === Boolean(data.secret)) {
        return bad
      }
      const secret = data.secret ?? `whsec_${randomBytes(32).toString('base64')}`
      if (
        !/^whsec_[a-zA-Z0-9+/]{22,}={0,2}$/.test(secret) ||
        Buffer.from(secret.slice(6), 'base64').toString('base64') !== secret.slice(6)
      ) {
        return bad
      }
      this.db
        .prepare('UPDATE hooks SET credentials=? WHERE id=?')
        .run(seal(this.key, id, JSON.stringify({ ...creds, secret })), id)
      return save(data.generate ? { secret } : {})
    }
    const [status, value] = this.admit(
      hook,
      `sample:${operation.operationId}`,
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
}
