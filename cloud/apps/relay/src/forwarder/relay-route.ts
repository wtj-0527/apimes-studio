import type { FleetNode } from './fleet-config.js'
import { DRAINED } from '../connections/host-session-close.js'
import type { HostSessionRegistry } from '../connections/host-session-registry.js'
import type { RelayIdentity } from '../credentials/credential-store.js'
import type { RevokedByOrigin } from '../credentials/credential-origins.js'
import { z } from 'zod'
import { ForwarderSettlement, IN_FLIGHT_MS } from './forwarder-settlement.js'
import { ForwarderReachability, type ForwarderReach } from './forwarder-reach.js'
import { FORWARDER_TIMING, type ForwarderTiming } from './forwarder-protocol.js'
import {
  type RelayRouteFile,
  RelayRouteSettingsSchema,
  type RelayRouteSettings,
  type RelayRouteState
} from './relay-route-state.js'
import { ForwarderTraffic } from './forwarder-traffic.js'
import { UsageReview } from './usage-review.js'

// Losing the latest count is harmless: the forwarder reports a running total.
const SAVE_TRAFFIC_MS = 30_000
const MAX_REPORTED_HELD = 200

/** The settings as APIMes sends them. */
const SettingsAnswerSchema = RelayRouteSettingsSchema.omit({
  limitBytes: true,
  resetDay: true,
  revokeInstalled: true,
  trafficEpoch: true
}).extend({
  limit_bytes: RelayRouteSettingsSchema.shape.limitBytes,
  reset_day: RelayRouteSettingsSchema.shape.resetDay,
  revoke_installed: RelayRouteSettingsSchema.shape.revokeInstalled,
  traffic_epoch: RelayRouteSettingsSchema.shape.trafficEpoch
})
const ReviewAnswerSchema = z.object({ source: z.string(), change: z.number() })
// The last report about a link that left may be late.
const LINK_REPORTED_MS = 15 * 60_000
const LINK_SAVED_MS = 60_000

/** What else ends when the forwarder is no longer used. */
export type WhenDisabled = {
  /** Repeated while it stays disabled, so every step must bear that. */
  enforce(): void
  revokeInstalled(revision: number): Promise<RevokedByOrigin>
}

const keyOf = ({ userId, relayHostId }: RelayIdentity) => `${userId}\0${relayHostId}`

/** Which relay carries each computer: this one, or the forwarder an administrator switched to. */
export class RelayRoute {
  private readonly state: RelayRouteState
  private readonly placed = new Map<string, RelayIdentity>()
  readonly settlement: ForwarderSettlement
  readonly review: UsageReview
  private readonly traffic: ForwarderTraffic
  private readonly linked: Map<string, number>
  /** A state file from before links were noted: for a while, whoever it may carry counts. */
  private readonly linksUnknownUntil: number
  private whenDisabled: WhenDisabled | null = null
  private revoking = false
  private pendingRevocation?: RelayRouteState['revoked']
  private dirtyPlacements = false
  private unsaved = false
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
    private readonly now: () => number = Date.now,
    trafficBytesPerSecond?: number,
    readonly node?: FleetNode
  ) {
    this.timing = { ...FORWARDER_TIMING, ...timing }
    this.state = file.read()
    if (!node && this.state.settings.policyRevision !== undefined) {
      if (this.state.placed.length || this.state.unsettled.length || this.state.settings.mode !== 'us') {
        throw new Error('return all fleet assignments to primary before downgrading')
      }
      delete this.state.settings.policyRevision
      delete this.state.settings.draining
    }
    for (const identity of this.state.placed) {
      this.placed.set(keyOf(identity), identity)
    }
    this.settlement = new ForwarderSettlement(this.state, () => this.save(), now)
    this.review = new UsageReview(this.state, now)
    this.traffic = new ForwarderTraffic(this.state, now, trafficBytesPerSecond)
    this.linked = new Map(this.state.linked?.map(({ userId, until }) => [userId, until]))
    this.linksUnknownUntil = this.state.linked ? 0 : now() + LINK_REPORTED_MS
    this.reachability = new ForwarderReachability(now)
    this.waitingSince = now()
  }

  /** An administrator stopped using the forwarder: whatever it asks is refused. */
  get retryRevision() {
    return this.state.settings.revision
  }
  get policyRevision() {
    return this.state.settings.policyRevision ?? 0
  }
  get disabled(): boolean {
    if (this.node && !this.node.enabled) return true
    return this.state.settings.disabled
  }

  onDisabled(whenDisabled: WhenDisabled): void {
    this.whenDisabled = whenDisabled
    this.enforceDisabled()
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
    return this.forwardsDesktop && this.coversUser(userId) && !this.state.settings.draining
  }

  /** This relay had APIMes approve a link of the account, or the forwarder still reports it. */
  linkSeen(userId: string): void {
    const until = this.now() + LINK_REPORTED_MS
    const known = this.linked.get(userId) ?? 0
    this.linked.set(userId, until)
    if (until - known > LINK_SAVED_MS) {
      for (const [id, end] of this.linked) {
        if (end <= this.now()) {
          this.linked.delete(id)
        }
      }
      this.save()
    }
  }

  /** Whether the forwarder may report links of this account: it was let onto it. */
  linkKnown(userId: string): boolean {
    return (
      (this.linked.get(userId) ?? 0) > this.now() ||
      (this.now() < this.linksUnknownUntil && this.forwardsLinksOf(userId))
    )
  }

  /** Accounts the forwarder may ask about. */
  accounts(): Set<string> {
    const linked = [...this.linked.keys()].filter((userId) => this.linkKnown(userId))
    return new Set([...this.reportable().map(({ userId }) => userId), ...linked])
  }

  /** Keeps usage nobody is charged for; APIMes lists it with the next report. */
  setAside(...usage: Parameters<UsageReview['add']>): void {
    this.review.add(...usage)
    this.save()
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
      if (this.node && (!this.belongsThere(identity) || !this.usable())) return false
      this.reachability.sent(identity)
      this.placed.set(key, { userId: identity.userId, relayHostId: identity.relayHostId })
      this.confirmed.add(key)
      this.settlement.returned(identity)
      this.dirtyPlacements = true
    }
    if (this.dirtyPlacements) {
      await this.file.savePlacements(() => this.save())
    }
    this.evict()
    return this.placed.has(key)
  }

  applySettings(input: unknown): void {
    const saved = this.state.settings
    const answer = SettingsAnswerSchema.safeParse(
      input && typeof input === 'object'
        ? {
            disabled: saved.disabled,
            revoke_installed: saved.revokeInstalled,
            traffic_epoch: saved.trafficEpoch,
            reset_day: saved.resetDay,
            ...input
          }
        : input
    )
    if (!answer.success) {
      this.log('settings_invalid', {})
      return
    }
    const {
      limit_bytes: limitBytes,
      reset_day: resetDay,
      revoke_installed: revokeInstalled,
      traffic_epoch: trafficEpoch,
      ...given
    } = answer.data
    const next = { ...given, limitBytes, resetDay, revokeInstalled, trafficEpoch }
    const before = this.state.settings
    if (JSON.stringify(next) === JSON.stringify(before)) {
      if (this.unsaved) this.save()
      return
    }
    if (next.revision < before.revision) {
      // APIMes sees the newer revision in the next report and answers above it.
      this.log('settings_stale', { revision: next.revision, current: before.revision })
      return
    }
    if (
      this.mode() === 'us' &&
      (next.revision !== before.revision || (this.node && next.mode !== 'us' && before.mode === 'us'))
    )
      this.traffic.switched()
    if (next.revision !== before.revision) {
      delete this.state.fallback
      this.reachability.clear()
      this.waitingSince = this.now()
    }
    if (trafficEpoch !== this.state.traffic.epoch) {
      this.traffic.restart(trafficEpoch)
    }
    // Limit edits during a disable belong to the same revocation, even while it commits.
    if (next.disabled && next.revokeInstalled && before.disabled && before.revokeInstalled) {
      this.state.revocationRevision ??= before.revision
    } else {
      delete this.state.revocationRevision
    }
    this.state.settings = next
    if (this.node) this.decideFallback()
    const { revision, mode, accounts, disabled } = next
    this.log('settings', { revision, mode, accounts: accounts.length, limitBytes, resetDay, disabled })
    this.enforceDisabled()
    if (this.node) this.evict()
    this.save()
  }

  /** APIMes wrote down what was set aside, up to some change. */
  reviewed(answer: unknown): void {
    const confirmed = ReviewAnswerSchema.safeParse(answer)
    if (confirmed.success && this.review.confirm(confirmed.data)) {
      this.save()
    }
  }

  // Nobody waits for the forwarder any more: what it still owes becomes a record to check.
  private enforceDisabled(): void {
    if (!this.disabled) {
      return
    }
    this.evict()
    const owed = [...new Set([...this.settlement.abandon(), ...this.linked.keys()])]
    this.linked.clear()
    if (owed.length > 0) {
      this.log('usage_abandoned', { accounts: owed.length })
      this.setAside(
        'unsettled',
        owed.map((user_id) => ({ user_id }))
      )
    }
    this.whenDisabled?.enforce()
  }

  private revokeInstalled(sessions: HostSessionRegistry): void {
    const { disabled, revokeInstalled } = this.state.settings
    const revision = this.state.revocationRevision ?? this.state.settings.revision
    const wanted = disabled && revokeInstalled && this.state.revoked?.revision !== revision
    if (!wanted || !this.whenDisabled || this.revoking) {
      return
    }
    if (this.pendingRevocation?.revision === revision) {
      this.save(this.pendingRevocation)
      this.pendingRevocation = undefined
      return
    }
    this.revoking = true
    void this.whenDisabled
      .revokeInstalled(revision)
      .then(({ hosts, ...counts }) => {
        // Their computers come straight back; a phone whose pairing just ended does not.
        const affected = new Set(hosts.map(keyOf))
        sessions.reviewSessions(({ identity, relayHostId }) =>
          affected.has(keyOf({ userId: identity.sub, relayHostId }))
            ? { ...DRAINED, sendDrainFirst: true }
            : null
        )
        this.pendingRevocation = { revision, ...counts }
        this.save(this.pendingRevocation)
        this.pendingRevocation = undefined
        this.log('pairings_revoked', { revision, ...counts })
      })
      .catch(() => this.log('pairings_revoke_failed', { revision }))
      .finally(() => {
        this.revoking = false
      })
  }

  /** The forwarder reported in. Answers the computers that should leave it. */
  heartbeat(
    controls: readonly RelayIdentity[],
    trafficCounter: number,
    forwardsDesktop = false
  ): RelayIdentity[] {
    this.heardAt = this.now()
    this.forwardsDesktop = forwardsDesktop && !this.disabled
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
    this.traffic.heard(trafficCounter, !this.disabled)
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
    const { settings, fallback, revoked } = this.state
    const review = this.review.status()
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
      ...this.traffic.status(settings.resetDay),
      // APIMes offers to disable the forwarder only to a relay that can.
      can_disable: true,
      disabled: this.disabled,
      traffic_epoch: settings.trafficEpoch,
      ...(revoked?.revision === (this.state.revocationRevision ?? settings.revision)
        ? {
            revoked: { devices: revoked.devices, invites: revoked.invites, new_devices: revoked.new_devices }
          }
        : {}),
      ...(this.state.review_unreadable ? { review_unreadable: true } : {}),
      ...(review ? { review } : {}),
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
      this.enforceDisabled()
      this.revokeInstalled(sessions)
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
      this.log('tick_failed', { reason: error instanceof Error ? error.message : 'unknown' })
    }
  }

  get activeHosts() {
    return this.placed.size
  }

  private mode(): RelayRouteSettings['mode'] {
    return this.state.fallback || this.disabled ? 'us' : this.state.settings.mode
  }

  coversUser(userId: string): boolean {
    const mode = this.mode()
    return (
      (mode === 'all' && (!this.node || !this.state.settings.accounts.includes(userId))) ||
      (mode === 'accounts' && this.state.settings.accounts.includes(userId))
    )
  }

  private covers(identity: RelayIdentity): boolean {
    return this.coversUser(identity.userId)
  }

  private belongsThere(identity: RelayIdentity): boolean {
    if (
      this.node &&
      !this.isPlaced(identity) &&
      (this.state.settings.draining || this.placed.size >= this.node.capacity)
    )
      return false
    return this.covers(identity) && !this.reachability.isHeld(identity)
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
      : settings.limitBytes > 0 && this.traffic.periodBytes(settings.resetDay) >= settings.limitBytes
        ? 'traffic'
        : null
    if (reason) {
      this.state.fallback = { revision: settings.revision, reason, at: this.now() }
      this.log('fallback', { revision: settings.revision, reason })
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
      this.log('returned', { computers: evicted })
      this.save()
    }
  }

  private async probe(): Promise<void> {
    const startedAt = this.now()
    if (this.disabled) {
      return
    }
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

  private log(event: string, fields: object): void {
    console.warn(JSON.stringify({ event: `apimes_relay_route_${event}`, cell: this.node?.id, ...fields }))
  }

  private save(revoked = this.state.revoked): void {
    this.state.placed = [...this.placed.values()]
    this.state.linked = [...this.linked].map(([userId, until]) => ({ userId, until }))
    this.unsaved = true
    this.file.write({ ...this.state, revoked })
    this.unsaved = false
    this.dirtyPlacements = false
    this.state.revoked = revoked
    this.savedAt = this.now()
  }
}
