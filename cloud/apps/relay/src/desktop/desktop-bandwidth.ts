import type { RelayConfig } from '../config.js'

type Limits = NonNullable<RelayConfig['desktop']>
type Flow = {
  account: string
  queue: { cost: number; send: () => void; video: boolean }[]
  bytes: number
  credit: number
}
const MAX_BACKLOG = 256 * 1024
const BURST = 20 * 1024
export class DesktopBandwidth {
  private flows = new Map<string, Flow>()
  private last = performance.now()
  private phoneBytes = 0
  private phoneSince = this.last
  private phoneMbps = 0
  private total = 0
  constructor(private limits: Limits) {}
  queuedBytes() {
    return this.total
  }
  phone(bytes: number) {
    this.phoneBytes += bytes
  }
  remove(id: string) {
    const flow = this.flows.get(id)
    if (flow) {
      this.total -= flow.bytes
    }
    this.flows.delete(id)
  }
  enqueue(id: string, account: string, size: number, send: () => void, video = false) {
    const cost = size + 80
    const flow: Flow = this.flows.get(id) ?? { account, bytes: 0, credit: 0, queue: [] }
    if (cost > BURST || flow.bytes + cost > MAX_BACKLOG || this.total + cost > 8 * 1024 * 1024) {
      return false
    }
    this.total += cost
    flow.bytes += cost
    const index = video ? -1 : flow.queue.findIndex((item) => item.video)
    if (index < 0) {
      flow.queue.push({ cost, send, video })
    } else {
      flow.queue.splice(index, 0, { cost, send, video })
    }
    this.flows.set(id, flow)
    return true
  }
  tick(now = performance.now()) {
    const elapsed = Math.max(0, Math.min(50, now - this.last))
    this.last = now
    if (now - this.phoneSince >= 250) {
      this.phoneMbps = (this.phoneBytes * 2.5 * 8) / 1000 / (now - this.phoneSince)
      this.phoneBytes = 0
      this.phoneSince = now
    }
    const active = [...this.flows.values()].filter((f) => f.queue.length)
    const counts = new Map<string, number>()
    for (const f of active) {
      counts.set(f.account, (counts.get(f.account) ?? 0) + 1)
    }
    // Charge both directions at the NIC plus 25% for framing and retransmission.
    const available = Math.min(this.limits.nodeMbps, Math.max(0, 400 - this.phoneMbps)) / 2.5
    for (const f of active) {
      const mbps = Math.min(
        this.limits.sessionMbps,
        this.limits.accountMbps / (counts.get(f.account) ?? 1),
        available / active.length
      )
      f.credit = Math.min(BURST, f.credit + elapsed * 125 * mbps)
      while (f.queue[0] && f.credit >= f.queue[0].cost && mbps > 0) {
        const frame = f.queue.shift()!
        f.credit -= frame.cost
        f.bytes -= frame.cost
        this.total -= frame.cost
        frame.send()
      }
      if (!f.queue.length) {
        f.credit = 0
      }
    }
  }
}
