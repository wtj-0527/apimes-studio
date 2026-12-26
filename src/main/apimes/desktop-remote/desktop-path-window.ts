import { resumeSecret } from './desktop-path-proof'

const floor = 32768
const restart = 262144
const ceiling = 4 * 1024 * 1024
// Queueing time allowed on top of the round trip.
const queue = 250

// Carriers are ordered, so the answer to a ping proves that everything written before it arrived.
// Without this limit the system buffers hold seconds of data on a slow link, ahead of every ping.
export class DesktopPathWindow {
  private marks: { id: string; total: number; inflight: number; at: number }[] = []
  private sent = 0
  private marked = 0
  private delivered = 0
  private limit = 65536
  private rtt = 600
  private last = 0
  constructor(private ping: (id: string) => void) {}
  full = () => this.sent - this.delivered >= this.limit
  wrote(bytes: number) {
    const at = performance.now()
    if (!this.marks.length && at - this.last > 2000) {
      // The link may have changed while idle.
      this.limit = Math.min(this.limit, restart)
      this.delivered = this.marked = this.sent
    }
    this.last = at
    this.sent += bytes
    if (this.sent - this.marked >= Math.max(8192, this.limit / 4)) {
      const id = resumeSecret()
      this.marked = this.sent
      this.marks.push({ id, total: this.sent, inflight: this.sent - this.delivered, at })
      this.ping(id)
    }
  }
  pong(id: unknown) {
    const index = this.marks.findIndex((mark) => mark.id === id)
    if (index === -1) {
      return false
    }
    const { total, inflight, at } = this.marks[index]!
    this.marks.splice(0, index + 1)
    this.delivered = total
    const elapsed = Math.max(1, performance.now() - at)
    this.rtt = Math.min(this.rtt, elapsed)
    const target = queue + this.rtt
    const fit = (inflight * target) / elapsed
    if (elapsed <= target) {
      this.limit = Math.min(ceiling, Math.max(this.limit, Math.min(2 * inflight, fit)))
    } else if (inflight > this.limit / 2) {
      this.limit = Math.max(floor, Math.min(this.limit, fit))
    }
    return true
  }
}
