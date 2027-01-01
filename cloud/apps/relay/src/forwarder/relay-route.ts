import { DRAINED } from '../connections/host-session-close.js'
import type { HostSessionRegistry } from '../connections/host-session-registry.js'
import type { RelayIdentity } from '../credentials/credential-store.js'
import { ForwarderSettlement } from './forwarder-settlement.js'
import { FORWARDER_TIMING, type ForwarderTiming } from './forwarder-protocol.js'
import {
  type RelayRouteFile,
  RelayRouteSettingsSchema,
  type RelayRouteSettings,
  type RelayRouteState
} from './relay-route-state.js'

// A computer that is sent to the forwarder this often without arriving stays here for a while.
const MAX_STRIKES = 4
const HOLD_MS = 60 * 60_000
// Losing the latest count is harmless: the forwarder reports a running total.
const SAVE_TRAFFIC_MS = 30_000

/** The settings as APIMes sends them. */
const SettingsAnswerSchema = RelayRouteSettingsSchema.omit({ limitBytes: true }).extend({
  limit_bytes: RelayRouteSettingsSchema.shape.limitBytes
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
  private readonly connected = new Set<string>()
  private readonly strikes = new Map<string, { count: number; heldUntil: number }>()
  private readonly timing: ForwarderTiming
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
    this.waitingSince = now()
  }

  isPlaced(identity: RelayIdentity): boolean {
    return this.placed.has(keyOf(identity))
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

  /** The computer asked where to connect; true sends it to the forwarder. */
  async place(identity: RelayIdentity, mint: () => Promise<void>): Promise<boolean> {
    const key = keyOf(identity)
    if (this.placed.has(key)) {
      if (!this.confirmed.has(key)) {
        // While this relay ran without the forwarder it may have answered with the newer epoch.
        await mint()
        this.confirmed.add(key)
      }
      if (!this.connected.has(key) || this.now() - this.heardAt > 3 * this.timing.heartbeatMs) {
        this.strike(key)
      }
    } else if (this.belongsThere(identity) && this.usable()) {
      await mint()
      this.strike(key)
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
    const { limit_bytes: limitBytes, ...given } = answer.data
    const next = { ...given, limitBytes }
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
      this.strikes.clear()
      this.waitingSince = this.now()
    }
    this.state.settings = next
    const { revision, mode, accounts } = next
    log('settings', { revision, mode, accounts: accounts.length, limitBytes })
    this.save()
  }

  /** The forwarder reported in. Answers the computers that should leave it. */
  heartbeat(controls: readonly RelayIdentity[], trafficCounter: number): RelayIdentity[] {
    this.heardAt = this.now()
    this.connected.clear()
    const leave: RelayIdentity[] = []
    for (const identity of controls) {
      const key = keyOf(identity)
      if (this.placed.has(key)) {
        this.connected.add(key)
        this.confirmed.add(key)
        this.strikes.delete(key)
      } else {
        leave.push(identity)
      }
    }
    const { traffic } = this.state
    // A smaller counter means the machine restarted and counts from zero.
    traffic.total +=
      trafficCounter >= traffic.counter ? trafficCounter - traffic.counter : trafficCounter
    traffic.counter = trafficCounter
    return leave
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
      traffic_bytes: Math.round(traffic.total),
      traffic_since_switch_bytes: Math.round(traffic.total - traffic.atSwitch)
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
        this.strike(keyOf(host))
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

  private belongsThere(identity: RelayIdentity): boolean {
    const mode = this.mode()
    const held = (this.strikes.get(keyOf(identity))?.heldUntil ?? 0) > this.now()
    return (
      !held &&
      (mode === 'all' ||
        (mode === 'accounts' && this.state.settings.accounts.includes(identity.userId)))
    )
  }

  private strike(key: string): void {
    const now = this.now()
    const entry = this.strikes.get(key)
    const count = entry && !(entry.heldUntil > 0 && entry.heldUntil <= now) ? entry.count + 1 : 1
    const heldUntil = count > MAX_STRIKES ? now + HOLD_MS : 0
    this.strikes.set(key, { count, heldUntil })
    if (heldUntil) {
      log('computer_held', {})
    }
  }

  private usable(): boolean {
    return this.now() - Math.min(this.heardAt, this.probedAt) < this.timing.unhealthyMs
  }

  private decideFallback(): void {
    const { settings, traffic } = this.state
    if (this.mode() === 'us') {
      return
    }
    const silent = !this.usable() && this.now() - this.waitingSince >= this.timing.unhealthyMs
    const reason = silent
      ? 'unhealthy'
      : settings.limitBytes > 0 && traffic.total >= settings.limitBytes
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
