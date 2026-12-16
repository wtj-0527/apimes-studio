import { createHmac, randomBytes } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
export class ConnectorMetrics {
  private salt = randomBytes(32)
  private values = new Map<string, number>()
  inc(name: string, amount = 1) {
    this.values.set(name, (this.values.get(name) ?? 0) + amount)
  }
  limit(account: string) {
    const tenant = createHmac('sha256', this.salt).update(account).digest('hex').slice(0, 16)
    const name = `rate_limited_total{tenant="${tenant}"}`
    this.inc(
      this.values.size < 10000 || this.values.has(name)
        ? name
        : 'rate_limited_total{tenant="overflow"}'
    )
  }
  render(db: DatabaseSync, now: number) {
    const pending = db
      .prepare(
        "SELECT count(*) n,min(queued_at) oldest FROM deliveries WHERE state!='done' AND expires>?"
      )
      .get(now)
    this.values.set('backlog', Number(pending?.n))
    this.values.set('oldest_seconds', Math.max(0, now - Number(pending?.oldest ?? now)) / 1000)
    for (const key of [
      'events_total',
      'invalid_signature_total',
      'duplicates_total',
      'ci_eval_failed_total',
      'expired_total',
      'redelivered_total',
      'refused_plan_total',
      'ack_seconds_sum',
      'ack_seconds_count'
    ]) {
      this.inc(key, 0)
    }
    return `${[...this.values].map(([name, value]) => `connector_${name} ${value}`).join('\n')}\n`
  }
}
