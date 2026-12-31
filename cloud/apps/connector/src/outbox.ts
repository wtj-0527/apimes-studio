import { ConnectorMetrics } from './metrics.js'
import { ConnectorUsage } from './usage.js'
import { DatabaseSync } from 'node:sqlite'
import { migrate } from './schema.js'
import {
  CONNECTOR_LIMITS,
  type ConnectorDelivery,
  type ConnectorAcksRequest,
  type ConnectorHelloRequest
} from '@apimes-cloud/connector-contract'

export type Owner = [account: string, machine: string]
/** ready: hold it until then. mergeKey: it replaces one still waiting. lane: after its lane's earlier ones. */
export type EnqueueOptions = { ready?: number; mergeKey?: string; lane?: string }
export type PlanPolicy = { enforced: boolean; purgeDays: number }
// Events that keep coming still reach the bot this long after the first.
const MAX_MERGE_WAIT_MS = 300000
export const LAPSED_ACCOUNTS = 'SELECT account FROM plans WHERE plan_until>0 AND plan_until<=?'
export class Outbox {
  readonly db: DatabaseSync
  readonly metrics?: ConnectorMetrics
  readonly usage?: ConnectorUsage
  private offered: string | null = null
  constructor(
    file: string,
    measure = process.env.CONNECTOR_METRICS_ENABLED === '1',
    readonly policy: PlanPolicy = { enforced: false, purgeDays: 0 },
    report = false
  ) {
    this.db = new DatabaseSync(file)
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=3000;`)
    migrate(this.db, file)
    if (
      !this.db
        .prepare('PRAGMA table_info(deliveries)')
        .all()
        .some((r) => r.name === 'queued_at')
    ) {
      this.db.exec('ALTER TABLE deliveries ADD COLUMN queued_at INTEGER')
    }
    if (measure) {
      this.metrics = new ConnectorMetrics()
    }
    if (report) {
      this.usage = new ConnectorUsage()
    }
  }
  close() {
    this.db.close()
  }
  transaction<T>(fn: () => T) {
    if (this.db.isTransaction) {
      return fn()
    }
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const value = fn()
      this.db.exec('COMMIT')
      return value
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }
  /**
   * Ends every hello that was answered with other features, once: its computer polls, gets
   * hello_required and says hello again. Deliveries stay queued meanwhile. Recorded per hello, so one
   * answered by an older build after a rollback, which records nothing, is ended too.
   */
  offers(features: readonly string[]) {
    this.offered = JSON.stringify([...features].sort())
    this.db.exec(
      'CREATE TABLE IF NOT EXISTS hello_features(account TEXT,machine TEXT,rev INTEGER,features TEXT,PRIMARY KEY(account,machine))'
    )
    this.db
      .prepare(
        'UPDATE hosts SET rev=rev+1 WHERE NOT EXISTS (SELECT 1 FROM hello_features f WHERE f.account=hosts.account AND f.machine=hosts.machine AND f.rev=hosts.rev AND f.features=?)'
      )
      .run(this.offered)
  }
  hello(owner: Owner, hello: ConnectorHelloRequest) {
    const rev = Number(
      this.db
        .prepare(`INSERT INTO hosts(account,machine,rev,first,hello) VALUES(?,?,1,1,?)
 ON CONFLICT(account,machine) DO UPDATE SET rev=rev+1,first=1,hello=excluded.hello RETURNING rev`)
        .get(...owner, JSON.stringify(hello))?.rev
    )
    if (this.offered) {
      this.db
        .prepare('INSERT OR REPLACE INTO hello_features VALUES(?,?,?,?)')
        .run(...owner, rev, this.offered)
    }
    return rev
  }
  plan(owner: Owner, until: number | null, issuedAt: number) {
    this.db
      .prepare(
        `INSERT INTO plans VALUES(?,?,?) ON CONFLICT(account) DO UPDATE SET
 plan_until=excluded.plan_until,plan_at=excluded.plan_at
 WHERE excluded.plan_at>plan_at OR (excluded.plan_at=plan_at AND
 (excluded.plan_until IS NULL OR excluded.plan_until<plan_until))`
      )
      .run(owner[0], until, issuedAt)
  }
  lapsed(account: string, now: number) {
    return (
      this.policy.enforced &&
      !this.db.prepare('SELECT 1 FROM plans WHERE account=? AND plan_until>?').get(account, now)
    )
  }
  refuse(account: string, now: number) {
    if (!this.lapsed(account, now)) {
      return false
    }
    this.metrics?.inc('refused_plan_total')
    this.usage?.add(account, 'refused_plan')
    return true
  }
  purgeBefore(now: number) {
    return this.policy.enforced && this.policy.purgeDays > 0
      ? now - this.policy.purgeDays * 86400000
      : null
  }
  sweep(now: number) {
    if (this.metrics || this.usage) {
      for (const row of this.db
        .prepare(
          "SELECT account,count(*) n FROM deliveries WHERE expires<=? AND state!='done' GROUP BY account"
        )
        .all(now)) {
        this.metrics?.inc('expired_total', Number(row.n))
        this.usage?.add(String(row.account), 'expired', Number(row.n))
      }
    }
    this.db.prepare('DELETE FROM deliveries WHERE expires<=?').run(now)
  }
  enqueue(owner: Owner, d: ConnectorDelivery, now: number, options: EnqueueOptions = {}) {
    if (this.refuse(owner[0], now) || d.expiresAt <= now || d.expiresAt > now + 86400000) {
      return 'invalid'
    }
    return this.transaction(() => {
      this.sweep(now)
      if (
        this.db
          .prepare('SELECT 1 FROM deliveries WHERE account=? AND machine=? AND id=?')
          .get(...owner, d.deliveryId)
      ) {
        return 'duplicate'
      }
      const { mergeKey = null, lane = null } = options
      let ready = options.ready ?? 0
      let queuedAt = now
      if (mergeKey) {
        const waiting = this.db
          .prepare(
            "DELETE FROM deliveries WHERE account=? AND machine=? AND merge_key=? AND state='queued' AND lease=0 RETURNING queued_at"
          )
          .get(...owner, mergeKey)
        if (waiting) {
          queuedAt = Number(waiting.queued_at)
          ready = Math.min(ready, Math.max(now, queuedAt + MAX_MERGE_WAIT_MS))
        }
      }
      if (
        Number(
          this.db
            .prepare("SELECT count(*) n FROM deliveries WHERE account=? AND state!='done'")
            .get(owner[0])?.n
        ) >= 1000
      ) {
        return 'full'
      }
      this.db
        .prepare(
          'INSERT INTO deliveries(account,machine,id,expires,body,queued_at,ready,merge_key,lane) VALUES(?,?,?,?,?,?,?,?,?)'
        )
        .run(
          ...owner,
          d.deliveryId,
          d.expiresAt,
          JSON.stringify(d),
          queuedAt,
          ready,
          mergeKey,
          lane
        )
      return 'queued'
    })
  }
  /** When this machine's next held-back delivery may go out; null when none is held back. */
  nextReady(owner: Owner, now: number) {
    const row = this.db
      .prepare(
        "SELECT min(ready) at FROM deliveries WHERE account=? AND machine=? AND state='queued' AND ready>?"
      )
      .get(...owner, now)
    return row?.at ? Number(row.at) : null
  }
  private host(owner: Owner, rev: number) {
    return this.db
      .prepare('SELECT first FROM hosts WHERE account=? AND machine=? AND rev=?')
      .get(...owner, rev)
  }
  poll(owner: Owner, rev: number, now: number, webhooks = true, github = true) {
    return this.transaction(() => {
      const host = this.host(owner, rev)
      if (!host || this.refuse(owner[0], now)) {
        return null
      }
      let unsettled
      if (host.first) {
        unsettled = this.db
          .prepare(
            "SELECT id deliveryId,json_extract(body,'$.conversation') conversation FROM deliveries WHERE account=? AND machine=? AND state='received' AND expires>?"
          )
          .all(...owner, now)
          .map((row) => ({
            deliveryId: String(row.deliveryId),
            conversation: JSON.parse(String(row.conversation))
          }))
        this.db.prepare('UPDATE hosts SET first=0 WHERE account=? AND machine=?').run(...owner)
      }
      const deliveries: ConnectorDelivery[] = []
      let bytes = 0
      const rows = this.db
        .prepare(
          `SELECT body,lease FROM deliveries d WHERE account=? AND machine=? AND state!='done' AND expires>? AND lease<=? AND ready<=? AND (? OR id NOT GLOB 'call_*') AND (? OR id NOT GLOB 'gh_*')
 AND (lane IS NULL OR NOT EXISTS (SELECT 1 FROM deliveries p WHERE p.account=d.account AND p.machine=d.machine AND p.lane=d.lane AND p.state!='done' AND p.expires>? AND p.rowid<d.rowid))
 ORDER BY rowid LIMIT ?`
        )
        .all(
          ...owner,
          now,
          now,
          now,
          Number(webhooks),
          Number(github),
          now,
          CONNECTOR_LIMITS.maxDeliveriesPerPoll
        )
      const lease = this.db.prepare(
        'UPDATE deliveries SET lease=? WHERE account=? AND machine=? AND id=?'
      )
      for (const row of rows) {
        const body = String(row.body)
        bytes += Buffer.byteLength(body)
        if (bytes > CONNECTOR_LIMITS.maxPollDeliveryBytes) {
          break
        }
        const d: ConnectorDelivery = JSON.parse(body)
        if (row.lease) {
          this.metrics?.inc('redelivered_total')
        }
        lease.run(now + 30000, ...owner, d.deliveryId)
        deliveries.push(d)
      }
      return { deliveries, unsettled }
    })
  }
  ack(owner: Owner, request: ConnectorAcksRequest, now: number) {
    return this.transaction(() => {
      if (this.refuse(owner[0], now) || !this.host(owner, request.helloRev)) {
        return false
      }
      const update = this.db.prepare(
        `UPDATE deliveries SET state=?,lease=?,result=? WHERE account=? AND machine=? AND id=? AND lease>0 AND expires>? AND state!='done' RETURNING queued_at`
      )
      for (const ack of request.acks) {
        const updated = update.get(
          ack.step,
          now + 120000,
          ack.step === 'done' ? JSON.stringify(ack.result) : null,
          ...owner,
          ack.deliveryId,
          now
        )
        if (ack.step === 'done' && updated) {
          this.db
            .prepare(
              "UPDATE deliveries SET body=json_remove(body,'$.sealed','$.phonePass') WHERE account=? AND machine=? AND id=? AND lane IS NOT NULL"
            )
            .run(...owner, ack.deliveryId)
          this.usage?.add(owner[0], 'delivered')
        }
        if (ack.step === 'done' && updated?.queued_at) {
          this.metrics?.inc('ack_seconds_count')
          this.metrics?.inc('ack_seconds_sum', Math.max(0, now - Number(updated.queued_at)) / 1000)
        }
      }
      return true
    })
  }
}
