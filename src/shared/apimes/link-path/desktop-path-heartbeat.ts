import { NetworkProbe } from './desktop-network-probe'
import { resumeSecret } from './desktop-path-proof'
import type { Carrier } from './desktop-path-types'

// Reliable transports double their retry interval, so a 2s outage can hold traffic for about 5s.
// LAN sockets retry sooner than peer and relay links.
const allowance = { direct: 5000, peer: 6500, relay: 6500 }

// Keeps one ping outstanding. Every carrier is ordered, so a second one could not overtake it.
export class DesktopPathHeartbeat {
  private path?: Carrier
  private timer?: ReturnType<typeof setTimeout>
  private challenge?: string
  private sent = 0
  private since = 0
  private rtt = 0
  private stalls = 0
  private silent = false
  private heardAt?: number
  private network = new NetworkProbe(() => this.path && this.lost(this.path, 'network_changed'))
  constructor(
    private suspect: () => void,
    private recovered: () => void,
    private lost: (path: Carrier, reason: string) => void,
    private pinged: (id: string) => void = () => {}
  ) {}
  get suspected() {
    return this.silent
  }
  get silentMs() {
    return this.heardAt === undefined ? undefined : performance.now() - this.heardAt
  }
  heard() {
    this.heardAt = performance.now()
    this.network.heard()
  }
  // The network moved under this path, so do not wait out the allowance.
  probe() {
    const path = this.path
    if (path) {
      this.network.start((id) => {
        path.send(JSON.stringify({ type: 'ping', id }))
        this.pinged(id)
      })
    }
  }
  start(path: Carrier) {
    this.stop()
    this.path = path
    this.heard()
    this.rtt = 0
    this.wait(2000, this.ping)
  }
  stop() {
    clearTimeout(this.timer)
    this.network.stop()
    this.path = undefined
    this.challenge = undefined
    this.silent = false
  }
  pong(id: unknown) {
    this.network.answered(id)
    if (!this.challenge || id !== this.challenge) {
      return false
    }
    const elapsed = performance.now() - this.sent
    // One answer delayed by loss must not make a later outage slow to find.
    const sample = Math.min(1000, elapsed, Math.max(50, 2 * this.rtt))
    this.rtt = this.rtt ? 0.75 * this.rtt + 0.25 * sample : sample
    this.challenge = undefined
    this.answered()
    // A late answer says little about the present, so ask again at once.
    this.wait(elapsed > 1000 ? 0 : 2000, this.ping)
    return true
  }
  // Only for proof that the peer received something sent on this binding.
  progress() {
    if (this.challenge) {
      this.answered()
      this.watch()
    }
  }
  private answered() {
    if (this.silent) {
      this.silent = false
      this.recovered()
    }
  }
  private wait(ms: number, run: (late: number) => void) {
    clearTimeout(this.timer)
    const due = performance.now() + ms
    this.timer = setTimeout(() => run(performance.now() - due), ms)
  }
  private ping = () => {
    const path = this.path!
    this.challenge = resumeSecret()
    this.sent = performance.now()
    this.stalls = 0
    try {
      path.send(JSON.stringify({ type: 'ping', id: this.challenge }))
      this.pinged(this.challenge)
    } catch {
      return this.lost(path, 'heartbeat_timeout')
    }
    this.watch()
  }
  private watch() {
    this.since = performance.now()
    this.wait(Math.max(2500, 8 * this.rtt), this.check)
  }
  private check = (late: number) => {
    const path = this.path!
    // After a stall or sleep the answer may still be waiting to be read.
    if (late > 1000 && this.stalls < 3) {
      this.stalls++
      return this.watch()
    }
    const limit = Math.min(13000, allowance[path.route] + 7 * this.rtt)
    const remaining = this.since + limit - performance.now()
    if (this.silent && remaining <= 0) {
      return this.lost(path, 'heartbeat_timeout')
    }
    if (!this.silent) {
      this.silent = true
      this.suspect()
    }
    if (this.path === path && this.challenge) {
      this.wait(Math.max(0, remaining), this.check)
    }
  }
}
