const counters = ['github_events', 'webhook_calls', 'delivered', 'expired', 'refused_plan'] as const
export type UsageCounter = (typeof counters)[number]
export type UsageCounts = Record<UsageCounter, number>
const ONLINE_MS = 120000
// Per-account counts since the last report; only kept when usage reports are on.
export class ConnectorUsage {
  private counts = new Map<string, UsageCounts>()
  private hosts = new Map<string, { account: string; at: number }>()
  add(account: string, counter: UsageCounter, amount = 1) {
    let row = this.counts.get(account)
    if (!row) {
      row = Object.fromEntries(counters.map((c) => [c, 0])) as UsageCounts
      this.counts.set(account, row)
    }
    row[counter] += amount
  }
  seen(account: string, machine: string, now: number) {
    this.hosts.set(`${account}:${machine}`, { account, at: now })
  }
  take(now: number) {
    const counts = this.counts
    this.counts = new Map()
    const online = new Map<string, number>()
    for (const [key, host] of this.hosts) {
      if (host.at <= now - ONLINE_MS) {
        this.hosts.delete(key)
      } else {
        online.set(host.account, (online.get(host.account) ?? 0) + 1)
      }
    }
    return { counts, online }
  }
}
