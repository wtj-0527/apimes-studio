import type { RelayRouteState } from './relay-route-state.js'
import { markDay, periodStart, periodTraffic } from './traffic-period.js'

/** 1 Gbps in each direction: more than the forwarder's plan can carry. */
const DEFAULT_BYTES_PER_SECOND = 250_000_000
// Heartbeats come every three seconds, but a late one and the next can arrive together.
const MIN_WINDOW_MS = 5_000
// Nothing is known about a machine heard for the first time but that it ran for a while.
const FIRST_WINDOW_MS = 24 * 60 * 60_000

/** The forwarder machine's running total, which only grows as fast as its network card can. */
export class ForwarderTraffic {
  private told = false

  constructor(
    private readonly state: Pick<RelayRouteState, 'traffic'>,
    private readonly now: () => number,
    private readonly bytesPerSecond = DEFAULT_BYTES_PER_SECOND
  ) {}

  heard(counter: number, counts = true): void {
    const { traffic } = this.state
    const now = this.now()
    markDay(traffic.days, now, traffic.total)
    // A smaller counter means the machine restarted and counts from zero.
    const delta = counter >= traffic.counter ? counter - traffic.counter : counter
    const first = traffic.at === undefined
    const window =
      traffic.at === undefined ? FIRST_WINDOW_MS : Math.max(MIN_WINDOW_MS, now - traffic.at)
    traffic.counter = counter
    traffic.at = now
    // A machine that took over has a past that was never this one's.
    if (!counts || (first && traffic.epoch > 0)) {
      return
    }
    const counted = Math.min(delta, (window / 1000) * this.bytesPerSecond)
    traffic.total += counted
    if (delta > counted) {
      traffic.ignored = Math.min(Number.MAX_SAFE_INTEGER, traffic.ignored + delta - counted)
      if (!this.told) {
        this.told = true
        console.warn(
          JSON.stringify({ event: 'apimes_relay_forwarder_traffic_implausible', delta, counted })
        )
      }
    }
  }

  /** Another machine, or a total nobody believes: the count starts over. */
  restart(epoch: number): void {
    this.state.traffic = { total: 0, counter: 0, atSwitch: 0, days: [], ignored: 0, epoch }
    this.told = false
  }

  switched(): void {
    this.state.traffic.atSwitch = this.state.traffic.total
  }

  periodBytes(resetDay: number): number {
    const { traffic } = this.state
    return periodTraffic(traffic.days, this.now(), resetDay, traffic.total)
  }

  status(resetDay: number) {
    const { traffic } = this.state
    return {
      traffic_bytes: Math.round(this.periodBytes(resetDay)),
      traffic_period_start: new Date(periodStart(this.now(), resetDay)).toISOString(),
      traffic_since_switch_bytes: Math.round(traffic.total - traffic.atSwitch),
      ...(traffic.ignored > 0 ? { traffic_ignored_bytes: Math.round(traffic.ignored) } : {})
    }
  }
}
