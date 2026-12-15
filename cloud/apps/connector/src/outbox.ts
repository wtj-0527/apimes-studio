import { ConnectorMetrics } from './metrics.js'
import { DatabaseSync } from 'node:sqlite'
import {
  CONNECTOR_LIMITS,
  type ConnectorDelivery,
  type ConnectorAcksRequest,
  type ConnectorHelloRequest
} from '@apimes-cloud/connector-contract'

export type Owner = [account: string, machine: string]
export class Outbox {
  readonly db: DatabaseSync
  readonly metrics?: ConnectorMetrics
  constructor(file: string, measure = process.env.CONNECTOR_METRICS_ENABLED === '1') {
    this.db = new DatabaseSync(file)
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=3000;`)
    if (this.db.prepare('PRAGMA user_version').get()?.user_version === 0) {
      this.db.exec(`BEGIN IMMEDIATE;
 CREATE TABLE hosts(account TEXT,machine TEXT,rev INTEGER,first INTEGER,hello TEXT,PRIMARY KEY(account,machine));
 CREATE TABLE deliveries(account TEXT,machine TEXT,id TEXT,expires INTEGER,body TEXT,state TEXT DEFAULT 'queued',lease INTEGER DEFAULT 0,result TEXT,PRIMARY KEY(account,machine,id));
 CREATE INDEX expiry ON deliveries(expires);
 CREATE INDEX pending ON deliveries(account,machine,state,lease);
 PRAGMA user_version=1; COMMIT;`)
    }
    if (this.db.prepare('PRAGMA user_version').get()?.user_version !== 1) {
      throw new Error('unsupported schema')
    }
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
  hello(owner: Owner, hello: ConnectorHelloRequest) {
    return Number(
      this.db
        .prepare(`INSERT INTO hosts VALUES(?,?,1,1,?)
 ON CONFLICT(account,machine) DO UPDATE SET rev=rev+1,first=1,hello=excluded.hello RETURNING rev`)
        .get(...owner, JSON.stringify(hello))?.rev
    )
  }
  sweep(now: number) {
    this.metrics?.inc(
      'expired_total',
      Number(
        this.db
          .prepare("SELECT count(*) n FROM deliveries WHERE expires<=? AND state!='done'")
          .get(now)?.n
      )
    )
    this.db.prepare('DELETE FROM deliveries WHERE expires<=?').run(now)
  }
  enqueue(owner: Owner, d: ConnectorDelivery, now: number) {
    if (d.expiresAt <= now || d.expiresAt > now + 86400000) {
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
          'INSERT INTO deliveries(account,machine,id,expires,body,queued_at) VALUES(?,?,?,?,?,?)'
        )
        .run(...owner, d.deliveryId, d.expiresAt, JSON.stringify(d), now)
      return 'queued'
    })
  }
  private host(owner: Owner, rev: number) {
    return this.db
      .prepare('SELECT first FROM hosts WHERE account=? AND machine=? AND rev=?')
      .get(...owner, rev)
  }
  poll(owner: Owner, rev: number, now: number, webhooks = true, github = true) {
    return this.transaction(() => {
      const host = this.host(owner, rev)
      if (!host) {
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
          `SELECT body,lease FROM deliveries WHERE account=? AND machine=? AND state!='done' AND expires>? AND lease<=? AND (? OR id NOT GLOB 'call_*') AND (? OR id NOT GLOB 'gh_*') ORDER BY rowid LIMIT ?`
        )
        .all(
          ...owner,
          now,
          now,
          Number(webhooks),
          Number(github),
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
      if (!this.host(owner, request.helloRev)) {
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
        if (ack.step === 'done' && updated?.queued_at) {
          this.metrics?.inc('ack_seconds_count')
          this.metrics?.inc('ack_seconds_sum', Math.max(0, now - Number(updated.queued_at)) / 1000)
        }
      }
      return true
    })
  }
}
