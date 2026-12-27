import { isIPv6 } from 'node:net'

export const DESKTOP_ADMISSION = {
  // Sockets that have not proved a ticket yet.
  slots: 64,
  // Extra slots for sources that proved a ticket in the last ten minutes.
  returningSlots: 16,
  slotsPerSource: 16,
  failuresPerSourcePerMinute: 30,
  // An IPv6 /48 holds many sources, so it has totals of its own. An IPv4 address never reaches them.
  slotsPerNetwork: 32,
  failuresPerNetworkPerMinute: 60,
  // An account has two links by default, so this is 15 for each of its four ends.
  provedPerAccountPerMinute: 60,
  concurrentChecks: 4,
  // Two round trips of 800 ms and one lost packet take under 5 s.
  proofMs: 5000,
  // Longer than the 4 s request to the authorization service.
  checkMs: 6000,
  // When every slot is taken, a socket can make room after this time divided by its network's slots.
  settledMs: 2000,
  returningMs: 600_000,
  remembered: 4096
} as const
const limits = DESKTOP_ADMISSION

export type DesktopEntry = {
  close?: () => void
  // False once the account has used up its connections for this minute.
  prove(account: string): boolean
  // Ends the entry. It counts against its source unless it was proved.
  end(): void
}
type Waiting = { source: string; network: string; at: number; entry: DesktopEntry }

// One IPv6 customer usually holds a whole /64.
export function desktopSource(address: string): string {
  if (!isIPv6(address) || address.includes('%')) {
    return address.slice(0, 64)
  }
  const host = new URL(`http://[${address}]`).hostname.slice(1, -1)
  const mapped = /^::ffff:([\da-f]+):([\da-f]+)$/.exec(host)
  if (mapped) {
    const [high, low] = mapped.slice(1).map((part) => Number.parseInt(part, 16))
    return [high! >> 8, high! & 255, low! >> 8, low! & 255].join('.')
  }
  const [left, right] = host.split('::')
  const head = left ? left.split(':') : []
  const tail = right ? right.split(':') : []
  const gap = right === undefined ? 0 : 8 - head.length - tail.length
  return [...head, ...Array<string>(gap).fill('0'), ...tail].slice(0, 4).join(':')
}

function desktopNetwork(source: string) {
  return source.split(':').slice(0, 3).join(':')
}

export class MinuteCounter {
  private counts = new Map<string, { since: number; count: number }>()
  get(key: string) {
    const entry = this.counts.get(key)
    return entry && performance.now() - entry.since < 60_000 ? entry.count : 0
  }
  add(key: string) {
    const count = this.get(key) + 1
    const since = count === 1 ? performance.now() : this.counts.get(key)!.since
    remember(this.counts, key, { since, count })
  }
}
function remember<T>(map: Map<string, T>, key: string, value: T) {
  map.delete(key)
  map.set(key, value)
  if (map.size > limits.remembered) {
    map.delete(map.keys().next().value!)
  }
}

export class DesktopAdmission {
  private waiting = new Set<Waiting>()
  private proved = 0
  private failures = new MinuteCounter()
  private networkFailures = new MinuteCounter()
  private accounts = new MinuteCounter()
  private returning = new Map<string, number>()
  private checks = 0
  private queue: (() => void)[] = []

  enter(address: string): DesktopEntry | undefined {
    const source = desktopSource(address)
    const network = desktopNetwork(source)
    const near = [...this.waiting].filter((item) => item.network === network)
    const mine = near.filter((item) => item.source === source).length
    const known = performance.now() - (this.returning.get(source) ?? -Infinity) < limits.returningMs
    const extra = known ? limits.returningSlots : 0
    if (
      mine >= limits.slotsPerSource ||
      this.failures.get(source) + mine >= limits.failuresPerSourcePerMinute ||
      // A source that proved a ticket does not depend on its neighbours.
      (!known && this.networkFailures.get(network) >= limits.failuresPerNetworkPerMinute) ||
      (near.length >= limits.slotsPerNetwork + extra && !this.makeRoom(network))
    ) {
      return undefined
    }
    if (this.waiting.size + this.proved >= limits.slots + extra && !this.makeRoom()) {
      return undefined
    }
    let state: 'waiting' | 'proved' | 'ended' = 'waiting'
    const entry: DesktopEntry = {
      prove: (account) => {
        if (state !== 'waiting' || this.accounts.get(account) >= limits.provedPerAccountPerMinute) {
          return false
        }
        state = 'proved'
        this.accounts.add(account)
        this.waiting.delete(item)
        this.proved++
        remember(this.returning, source, performance.now())
        return true
      },
      end: () => {
        if (state === 'waiting') {
          this.waiting.delete(item)
          this.failures.add(source)
          this.networkFailures.add(network)
        } else if (state === 'proved') {
          this.proved--
        }
        state = 'ended'
      }
    }
    const item = { source, network, at: performance.now(), entry }
    this.waiting.add(item)
    return entry
  }

  // Age times the number of slots its network holds decides, so a lone slot is kept longest.
  // Inside one full network, its sources are compared instead.
  private makeRoom(within?: string) {
    const items = [...this.waiting].filter((item) => !within || item.network === within)
    const group = within ? 'source' : 'network'
    const held = new Map<string, number>()
    for (const item of items) {
      held.set(item[group], (held.get(item[group]) ?? 0) + 1)
    }
    const now = performance.now()
    let most: number = limits.settledMs
    let chosen: Waiting | undefined
    for (const item of items) {
      const weight = (now - item.at) * held.get(item[group])!
      if (weight >= most) {
        most = weight
        chosen = item
      }
    }
    chosen?.entry.end()
    chosen?.entry.close?.()
    return chosen !== undefined
  }

  // First checks take turns, so more waiting sockets do not mean more load on the service.
  async check<T>(run: () => Promise<T>): Promise<T> {
    if (this.checks < limits.concurrentChecks) {
      this.checks++
    } else {
      await new Promise<void>((resolve) => this.queue.push(resolve))
    }
    try {
      return await run()
    } finally {
      const next = this.queue.shift()
      if (next) {
        next()
      } else {
        this.checks--
      }
    }
  }
}
