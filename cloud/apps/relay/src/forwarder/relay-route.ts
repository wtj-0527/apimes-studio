import { DRAINED } from '../connections/host-session-close.js'
import type { HostSessionRegistry } from '../connections/host-session-registry.js'
import type { RelayIdentity } from '../credentials/credential-store.js'
import { ForwarderSettlement, IN_FLIGHT_MS } from './forwarder-settlement.js'
import { ForwarderReachability, type ForwarderReach } from './forwarder-reach.js'
import { FORWARDER_TIMING, type ForwarderTiming } from './forwarder-protocol.js'
import {
  type RelayRouteFile,
  RelayRouteSettingsSchema,
  type RelayRouteSettings,
  type RelayRouteState
} from './relay-route-state.js'
import { markDay, periodStart, periodTraffic } from './traffic-period.js'

// Losing the latest count is harmless: the forwarder reports a running total.
const SAVE_TRAFFIC_MS = 30_000
const MAX_REPORTED_HELD = 200

/** The settings as APIMes sends them. */
const SettingsAnswerSchema = RelayRouteSettingsSchema.omit({
  limitBytes: true,
  resetDay: true
}).extend({
  limit_bytes: RelayRouteSettingsSchema.shape.limitBytes,
  reset_day: RelayRouteSettingsSchema.shape.resetDay
})

const keyOf = ({ userId, relayHostId }: RelayIdentity) => `${userId}\0${relayHostId}`

function log(event: string, fields: object): void {
  console.warn(JSON.stringify({ event: `apimes_relay_route_${event}`, ...fields }))
}

/** Which relay carries each computer: this one, or the forwarder an administrator switched to. */
export class RelayRoute {
  private readonly state: RelayRouteState
  private readonly placed = new Map<string, RelayIdentity>()
  readonly settlement: ForwarderSettlement
  /** Placed computers whose epoch this process gave out, or that it saw on the forwarder. */
  private readonly confirmed = new Set<string>()
  private readonly absentSince = new Map<string, number>()
  private readonly connected = new Set<string>()
  private readonly reachability: ForwarderReachability
  private readonly reports = new Map<string, ForwarderReach>()
  private readonly timing: ForwarderTiming
  /** The forwarder said it carries links between computers. */
  private forwardsDesktop = false
  private heardAt = Number.NEGATIVE_INFINITY
  private probedAt = Number.NEGATIVE_INFINITY
  // A restart or a switch gives the forwarder the full wait to be heard.
  private waitingSince: number
  private lastProbeAt = 0
  private checkedAt: number | null = null
  private timer: ReturnType<typeof setInterval> | null = null
  private savedAt = 0

  constructor(
    private readonly file: RelayRouteFile,
    readonly forwarderUrl: string,
    timing: Partial<ForwarderTiming> = {},
    private readonly now: () => number = Date.now
  ) {
    this.timing = { ...FORWARDER_TIMING, ...timing }
    this.state = file.read()
    for (const identity of this.state.placed) {
      this.placed.set(keyOf(identity), identity)
    }
    this.settlement = new ForwarderSettlement(this.state, () => this.save(), now)
    this.reachability = new ForwarderReachability(now)
    this.waitingSince = now()
  }

  isPlaced(identity: RelayIdentity): boolean {
    return this.placed.has(keyOf(identity))
  }

  // An epoch read can finish after the placement was retired.
  recordVerifiedControl(identity: RelayIdentity): boolean {
    const key = keyOf(identity)
    if (!this.placed.has(key)) {
      return false
    }
    this.absentSince.delete(key)
    return true
  }

  hasHost(relayHostId: string): boolean {
    return [...this.placed.values()].some((identity) => identity.relayHostId === relayHostId)
  }

  wasPlaced(identity: RelayIdentity): boolean {
    return this.isPlaced(identity) || this.settlement.owes(identity)
  }

  /** Computers on the forwarder, and those it still has usage to report for. */
  reportable(): RelayIdentity[] {
    return [...this.placed.values(), ...this.settlement.identities()]
  }

  /** Whether the forwarder may carry a link between this account's computers. */
  forwardsLinksOf(userId: string): boolean {
    return this.forwardsDesktop && this.coversUser(userId)
  }

  /** What a computer says with its next question. */
  reported(identity: RelayIdentity, reach: ForwarderReach): void {
    this.reports.set(keyOf(identity), reach)
  }

  /** The forwarder this computer is kept away from, or undefined. */
  awayFrom(identity: RelayIdentity): string | undefined {
    return !this.isPlaced(identity) && this.covers(identity) && this.reachability.isHeld(identity)
      ? this.forwarderUrl
      : undefined
  }

  /** One of the account's connections to this relay broke off. */
  trouble(userId: string): void {
    this.reachability.trouble(userId)
  }

  /** The computer asked where to connect; true sends it to the forwarder. */
  async place(identity: RelayIdentity, mint: () => Promise<void>): Promise<boolean> {
    const key = keyOf(identity)
    this.absentSince.delete(key)
    const reach = this.reports.get(key)
    this.reports.delete(key)
    if (reach) {
      this.reachability.reported(identity, reach)
    }
    if (this.placed.has(key)) {
      if (!this.confirmed.has(key)) {
        // While this relay ran without the forwarder it may have answered with the newer epoch.
        await mint()
        this.confirmed.add(key)
      }
      // While this relay does not hear the forwarder, nobody knows who reached it.
      if (!this.connected.has(key) && this.now() - this.heardAt <= 3 * this.timing.heartbeatMs) {
        this.reachability.missed(identity, reach)
      }
    } else if (this.belongsThere(identity) && this.usable()) {
      await mint()
      this.reachability.sent(identity)
      this.placed.set(key, { userId: identity.userId, relayHostId: identity.relayHostId })
      this.confirmed.add(key)
      this.settlement.returned(identity)
      this.save()
    }
    this.evict()
    return this.placed.has(key)
  }

  applySettings(input: unknown): void {
    const answer = SettingsAnswerSchema.safeParse(input)
    if (!answer.success) {
      log('settings_invalid', {})
      return
    }
    const { limit_bytes: limitBytes, reset_day: resetDay, ...given } = answer.data
    const next = { ...given, limitBytes, resetDay }
    const before = this.state.settings
    if (JSON.stringify(next) === JSON.stringify(before)) {
      return
    }
    if (next.revision < before.revision) {
      // APIMes sees the newer revision in the next report and answers above it.
      log('settings_stale', { revision: next.revision, current: before.revision })
      return
    }
    if (next.revision !== before.revision) {
      if (this.mode() === 'us') {
        this.state.traffic.atSwitch = this.state.traffic.total
      }
      delete this.state.fallback
      this.reachability.clear()
      this.waitingSince = this.now()
    }
    this.state.settings = next
    const { revision, mode, accounts } = next
    log('settings', { revision, mode, accounts: accounts.length, limitBytes, resetDay })
    this.save()
  }

  /** The forwarder reported in. Answers the computers that should leave it. */
  heartbeat(
    controls: readonly RelayIdentity[],
    trafficCounter: number,
    forwardsDesktop = false
  ): RelayIdentity[] {
    this.heardAt = this.now()
    this.forwardsDesktop = forwardsDesktop
    this.connected.clear()
    const leave: RelayIdentity[] = []
    for (const identity of controls) {
      const key = keyOf(identity)
      if (this.placed.has(key)) {
        this.connected.add(key)
        this.confirmed.add(key)
      } else {
        leave.push(identity)
      }
    }
    for (const key of this.placed.keys()) {
      if (this.connected.has(key)) {
        this.absentSince.delete(key)
      } else if (!this.absentSince.has(key)) {
        this.absentSince.set(key, this.heardAt)
      }
    }
    this.reachability.seen((identity) => this.connected.has(keyOf(identity)))
    const { traffic } = this.state
    markDay(traffic.days, this.now(), traffic.total)
    // A smaller counter means the machine restarted and counts from zero.
    traffic.total +=
      trafficCounter >= traffic.counter ? trafficCounter - traffic.counter : trafficCounter
    traffic.counter = trafficCounter
    return leave
  }

  // Pin the observed absence before asking the website. A reconnect can reuse the same epoch.
  prepareSettlement(rows: Parameters<ForwarderSettlement['counted']>[0], arrivedAt: number) {
    const active = new Set(rows.filter((row) => row.hosts || row.phones).map((row) => row.user_id))
    const candidates: { key: string; host: RelayIdentity; since: number }[] = []
    for (const [key, since] of this.absentSince) {
      const host = this.placed.get(key)
      if (
        host &&
        !active.has(host.userId) &&
        this.heardAt > since &&
        arrivedAt - since >= IN_FLIGHT_MS &&
        arrivedAt - this.heardAt < this.timing.unhealthyMs
      ) {
        candidates.push({ key, host, since })
      }
    }
    return () => {
      for (const { key, host, since } of candidates) {
        if (this.placed.get(key) !== host || this.absentSince.get(key) !== since) {
          continue
        }
        this.absentSince.delete(key)
        this.placed.delete(key)
        this.confirmed.delete(key)
      }
      this.settlement.counted(rows, undefined, arrivedAt)
    }
  }

  status() {
    const { settings, fallback, traffic } = this.state
    return {
      revision: settings.revision,
      effective: this.mode(),
      healthy: this.usable(),
      checked_at: this.checkedAt === null ? null : new Date(this.checkedAt).toISOString(),
      ...(fallback
        ? {
            fallback: {
              revision: fallback.revision,
              reason: fallback.reason,
              at: new Date(fallback.at).toISOString()
            }
          }
        : {}),
      traffic_bytes: Math.round(this.periodBytes()),
      traffic_period_start: new Date(periodStart(this.now(), settings.resetDay)).toISOString(),
      traffic_since_switch_bytes: Math.round(traffic.total - traffic.atSwitch),
      ...(this.forwardsDesktop ? { desktop_url: this.forwarderUrl } : {}),
      held: this.reachability
        .held()
        .filter((identity) => this.covers(identity))
        .slice(0, MAX_REPORTED_HELD)
        .map(({ userId, relayHostId, until, reason }) => ({
          user_id: userId,
          host_id: relayHostId,
          until: new Date(until).toISOString(),
          reason
        }))
    }
  }

  start(sessions: HostSessionRegistry): void {
    this.timer = setInterval(() => this.tick(sessions), this.timing.heartbeatMs)
    this.timer.unref()
    void this.probe()
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer)
    }
    this.save()
  }

  private tick(sessions: HostSessionRegistry): void {
    try {
      void this.probe()
      this.decideFallback()
      this.evict()
      sessions.reviewSessions(({ state, identity, relayHostId }) => {
        const host = { userId: identity.sub, relayHostId }
        if (state !== 'active') {
          return null
        }
        if (this.isPlaced(host)) {
          return { ...DRAINED, sendDrainFirst: true }
        }
        if (!this.belongsThere(host) || !this.usable()) {
          return null
        }
        // Counts only one that keeps coming back here instead of asking.
        this.reachability.missed(host)
        return this.belongsThere(host) ? { ...DRAINED, sendDrainFirst: true } : null
      })
      if (this.now() - this.savedAt >= SAVE_TRAFFIC_MS) {
        this.save()
      }
    } catch (error) {
      log('tick_failed', { reason: error instanceof Error ? error.message : 'unknown' })
    }
  }

  private mode(): RelayRouteSettings['mode'] {
    return this.state.fallback ? 'us' : this.state.settings.mode
  }

  private coversUser(userId: string): boolean {
    const mode = this.mode()
    return mode === 'all' || (mode === 'accounts' && this.state.settings.accounts.includes(userId))
  }

  private covers(identity: RelayIdentity): boolean {
    return this.coversUser(identity.userId)
  }

  private belongsThere(identity: RelayIdentity): boolean {
    return this.covers(identity) && !this.reachability.isHeld(identity)
  }

  private periodBytes(): number {
    const { settings, traffic } = this.state
    return periodTraffic(traffic.days, this.now(), settings.resetDay, traffic.total)
  }

  private usable(): boolean {
    return this.now() - Math.min(this.heardAt, this.probedAt) < this.timing.unhealthyMs
  }

  private decideFallback(): void {
    const { settings } = this.state
    if (this.mode() === 'us') {
      return
    }
    const silent = !this.usable() && this.now() - this.waitingSince >= this.timing.unhealthyMs
    const reason = silent
      ? 'unhealthy'
      : settings.limitBytes > 0 && this.periodBytes() >= settings.limitBytes
        ? 'traffic'
        : null
    if (reason) {
      this.state.fallback = { revision: settings.revision, reason, at: this.now() }
      log('fallback', { revision: settings.revision, reason })
      this.save()
    }
  }

  private evict(): void {
    let evicted = 0
    for (const [key, identity] of this.placed) {
      if (!this.belongsThere(identity)) {
        this.placed.delete(key)
        this.absentSince.delete(key)
        this.connected.delete(key)
        this.confirmed.delete(key)
        this.settlement.left(identity)
        evicted++
      }
    }
    if (evicted > 0) {
      log('returned', { computers: evicted })
      this.save()
    }
  }

  private async probe(): Promise<void> {
    const startedAt = this.now()
    if (startedAt - this.lastProbeAt < this.timing.probeMs) {
      return
    }
    this.lastProbeAt = startedAt
    try {
      const response = await fetch(new URL('/health', this.forwarderUrl), {
        redirect: 'error',
        signal: AbortSignal.timeout(this.timing.requestMs)
      })
      await response.body?.cancel()
      if (response.ok) {
        this.probedAt = this.now()
      }
    } catch {
      // Unanswered: probedAt ages until the fallback decides.
    }
    this.checkedAt = this.now()
  }

  private save(): void {
    this.state.placed = [...this.placed.values()]
    this.file.write(this.state)
    this.savedAt = this.now()
  }
}
