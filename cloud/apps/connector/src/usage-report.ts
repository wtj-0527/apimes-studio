import { randomUUID } from 'node:crypto'
import type { Outbox } from './outbox.js'
import type { UsageCounts } from './usage.js'

// Every minute, per active account: online computers, this minute's counts, and the current
// GitHub repo and webhook totals (apimes studioplan, POST /api/v1/studio-plan/connector/report).
export type UsageAccount = UsageCounts & {
  user_id: string
  hosts: number
  github_repos: number
  webhooks: number
}
export type UsageReport = {
  report_id: string
  period_start: number
  period_end: number
  accounts: UsageAccount[]
}
const MINUTE = 60000
const KEEP_MS = 60 * MINUTE
const MAX_BACKOFF_MS = 5 * MINUTE
export class UsageReporter {
  readonly queue: UsageReport[] = []
  private since: number
  private failures = 0
  constructor(
    private outbox: Outbox,
    private url: string,
    private secret: string,
    private request: typeof fetch = fetch,
    now = Date.now()
  ) {
    this.since = now
  }
  collect(now: number) {
    const usage = this.outbox.usage
    if (!usage) {
      return
    }
    const { counts, online } = usage.take(now)
    const tables = new Set(
      this.outbox.db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('gh_repos','hooks')"
        )
        .all()
        .map((row) => row.name)
    )
    const count = (sql: string, account: string) =>
      Number(this.outbox.db.prepare(sql).get(account)?.n ?? 0)
    const accounts: UsageAccount[] = []
    for (const account of new Set([...counts.keys(), ...online.keys()])) {
      if (!/^[1-9]\d{0,18}$/.test(account)) {
        continue
      }
      accounts.push({
        user_id: account,
        hosts: online.get(account) ?? 0,
        github_events: 0,
        webhook_calls: 0,
        delivered: 0,
        expired: 0,
        refused_plan: 0,
        ...counts.get(account),
        github_repos: tables.has('gh_repos')
          ? count(
              "SELECT count(DISTINCT installation||'/'||repo) n FROM gh_repos WHERE account=?",
              account
            )
          : 0,
        webhooks: tables.has('hooks')
          ? count("SELECT count(*) n FROM hooks WHERE account=? AND state!='pending'", account)
          : 0
      })
    }
    if (accounts.length) {
      this.queue.push({
        report_id: randomUUID(),
        period_start: this.since,
        period_end: now,
        accounts
      })
    }
    this.since = now
  }
  // Sends oldest first and keeps each report_id across retries; returns the backoff after a
  // network error, 429 or 5xx. Other answers settle the report.
  async flush(now: number) {
    const fresh = this.queue.filter((r) => r.period_end > now - KEEP_MS)
    if (fresh.length < this.queue.length) {
      console.warn('usage reports dropped', this.queue.length - fresh.length)
      this.queue.splice(0, this.queue.length, ...fresh)
    }
    for (let report = this.queue[0]; report; report = this.queue[0]) {
      const status = await this.request(this.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.secret}` },
        body: JSON.stringify(report),
        redirect: 'error',
        signal: AbortSignal.timeout(10000)
      }).then(
        (response) => response.status,
        () => 0
      )
      if (!status || status === 429 || status >= 500) {
        if (!this.failures) {
          console.warn('usage report failed', status)
        }
        this.failures++
        return Math.min(MAX_BACKOFF_MS, 5000 * 2 ** (this.failures - 1))
      }
      if (status >= 300) {
        console.warn('usage report rejected', status)
      }
      this.failures = 0
      this.queue.shift()
    }
    return null
  }
  start() {
    let busy = false
    let retry: NodeJS.Timeout | undefined
    const send = () => {
      if (busy || retry) {
        return
      }
      busy = true
      void this.flush(Date.now()).then((delay) => {
        busy = false
        if (delay !== null) {
          retry = setTimeout(() => {
            retry = undefined
            send()
          }, delay)
          retry.unref()
        }
      })
    }
    const tick = setInterval(() => {
      this.collect(Date.now())
      send()
    }, MINUTE)
    tick.unref()
    return () => {
      clearInterval(tick)
      clearTimeout(retry)
    }
  }
}
