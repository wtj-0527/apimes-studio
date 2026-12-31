import { resumeSecret } from './desktop-path-proof'

const floor = 32768
// Little enough to cross a slow link before it adds much to a measured round trip.
const probe = 16384
const restart = 262144
const ceiling = 4 * 1024 * 1024
// Queueing time allowed on top of the round trip.
const queue = 250
const slowest = 1500
const measureEvery = 10000

// Carriers are ordered, so the answer to a ping proves that everything written before it arrived.
// Without this limit the system buffers hold seconds of data on a slow link, ahead of every ping.
// Invariant: while full, a mark is outstanding. Heartbeat pings are marks too, so a lost one is
// made up for within seconds or the heartbeat ends the path.
export class DesktopPathWindow {
  private marks: { id: string; total: number; inflight: number; at: number }[] = []
  private sent = 0
  private marked = 0
  private delivered = 0
  private limit = 65536
  private rtt = Infinity
  private measured = -Infinity
  private draining = false
  private last = 0
  private growAfter = 0
  constructor(
    private ping: (id: string) => void,
    private peer = false
  ) {}
  get waiting() {
    return this.marks.length > 0
  }
  full = () => this.sent - this.delivered >= this.allowed
  private get allowed() {
    return this.draining ? Math.max(probe, this.limit / 4) : this.limit
  }
  wrote(bytes: number) {
    const at = performance.now()
    // Early WebRTC bursts can fill an ordered channel ahead of pongs before congestion shows up.
    if (this.peer && !this.sent) {
      this.growAfter = at + queue
    }
    if (at - this.last > 2000) {
      // The link may have changed while idle.
      this.limit = Math.min(this.limit, restart)
    }
    this.last = at
    this.sent += bytes
    // A round trip measured behind a queue looks longer, so empty it now and then.
    const wait = this.limit === floor ? 1000 : measureEvery
    if (this.rtt !== Infinity && at - this.measured > wait) {
      this.draining = true
    }
    if (this.sent - this.marked >= Math.max(8192, this.allowed / 4)) {
      this.mark()
    } else {
      this.settle()
    }
  }
  // Records a ping that was just written.
  note(id: string) {
    this.marked = this.sent
    const inflight = this.sent - this.delivered
    this.marks.push({ id, total: this.sent, inflight, at: performance.now() })
  }
  pong(id: unknown) {
    const index = this.marks.findIndex((mark) => mark.id === id)
    if (index === -1) {
      return false
    }
    const { total, inflight, at } = this.marks[index]!
    this.marks.splice(0, index + 1)
    this.delivered = total
    const now = performance.now()
    const elapsed = Math.max(1, now - at)
    this.measure(elapsed, inflight, now)
    const target = queue + Math.min(slowest, this.rtt)
    const fit = (inflight * target) / elapsed
    if (elapsed <= target && at >= this.growAfter) {
      this.limit = Math.min(ceiling, Math.max(this.limit, Math.min(2 * inflight, fit)))
    } else if (elapsed > target && inflight > this.limit / 2) {
      this.limit = Math.max(floor, Math.min(this.limit, fit))
    }
    this.settle()
    return true
  }
  private measure(elapsed: number, inflight: number, now: number) {
    const clear = inflight <= (this.draining ? this.allowed + 11264 : probe)
    if (elapsed <= this.rtt || (clear && now - this.measured > 1000)) {
      this.rtt = elapsed
      this.measured = now
    }
    if (clear) {
      this.draining = false
    }
  }
  private mark() {
    const id = resumeSecret()
    this.ping(id)
    this.note(id)
  }
  // The limit can shrink below what was written after the last mark.
  private settle() {
    if (!this.marks.length && this.full()) {
      this.mark()
    }
  }
}
