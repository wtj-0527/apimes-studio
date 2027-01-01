import type { RelayIdentity } from '../credentials/credential-store.js'

/** What a computer says about the forwarder when it asks where to connect; older ones say nothing. */
export const RELAY_REACH_HEADER = 'x-apimes-relay-reach'
/** Names the forwarder a computer is kept away from, for it to probe. Older computers ignore it. */
export const RELAY_AWAY_HEADER = 'x-apimes-relay-away'
/** `blocked`: only the forwarder failed. `offline`: this relay failed too. `back`: it answers again. */
export type ForwarderReach = 'blocked' | 'offline' | 'back'

export function readForwarderReach(header: string | undefined): ForwarderReach | undefined {
  return header === 'blocked' || header === 'offline' || header === 'back' ? header : undefined
}

const MINUTE = 60_000
const HOLD_MS = [2, 5, 15, 30].map((minutes) => minutes * MINUTE)
// However often a computer asks within one window, it counts as one miss.
const WINDOW_MS = 45_000
// A computer trying the forwarder again after a hold has nothing to prove but one window.
const RETURN_WINDOW_MS = 20_000
const MISSES = 2
const MISS_LIFE_MS = 10 * MINUTE
// Silent for longer than its own retries, it could not reach this relay either, or slept.
const ASK_GAP_MS = 90_000
// Its account's other connection here dropped this recently: the network, not the forwarder.
const TROUBLE_MS = MINUTE
// However bad its network looks, one that kept asking this long is served here.
const PATIENCE_MS = 5 * MINUTE
const PATIENCE_ASKS = 4
const SETTLED_MS = 10 * MINUTE
const FORGET_MS = 60 * MINUTE
// So many accounts missing it at once is the forwarder's failure, not theirs.
const CROWD_ACCOUNTS = 3
const CROWD_MS = 2 * MINUTE

type Entry = {
  identity: RelayIdentity
  askedAt: number
  /** Since when, and how often, it has asked without reaching the forwarder. */
  tryingSince: number
  asks: number
  windowAt: number
  misses: number
  missedAt: number
  /** Holds since it last stayed on the forwarder; picks the next hold's length. */
  level: number
  heldUntil: number
  reason: 'unreachable' | 'crowd'
  /** It left a hold early on its own word. If that failed, the next hold runs its full time. */
  early: boolean
  upSince: number | null
}

const keyOf = ({ userId, relayHostId }: RelayIdentity) => `${userId}\0${relayHostId}`

/** Which computers cannot reach the forwarder, and how long each is served here instead. */
export class ForwarderReachability {
  private readonly entries = new Map<string, Entry>()
  private readonly troubled = new Map<string, number>()

  constructor(private readonly now: () => number) {}

  clear(): void {
    this.entries.clear()
  }

  isHeld(identity: RelayIdentity): boolean {
    return (this.entries.get(keyOf(identity))?.heldUntil ?? 0) > this.now()
  }

  held() {
    return [...this.entries.values()]
      .filter((entry) => this.isHeld(entry.identity))
      .map(({ identity, heldUntil, reason }) => ({ ...identity, until: heldUntil, reason }))
  }

  /** One of the account's connections to this relay broke off. */
  trouble(userId: string): void {
    this.troubled.set(userId, this.now())
  }

  /** The computer was just sent to the forwarder. */
  sent(identity: RelayIdentity): void {
    const now = this.now()
    const entry = this.entries.get(keyOf(identity)) ?? this.add(identity)
    entry.askedAt = now
    entry.windowAt = now
    entry.tryingSince = now
    entry.asks = 0
    entry.misses = 0
    entry.upSince = null
  }

  reported(identity: RelayIdentity, reach: ForwarderReach): void {
    const entry = this.entries.get(keyOf(identity))
    if (reach === 'back' && entry && this.isHeld(identity) && !entry.early) {
      entry.heldUntil = 0
      entry.early = true
    }
  }

  /** It should be on the forwarder and is not, yet it reached this relay. */
  missed(identity: RelayIdentity, reach?: ForwarderReach): void {
    const now = this.now()
    const entry = this.entries.get(keyOf(identity)) ?? this.add(identity)
    const gap = now - entry.askedAt
    entry.askedAt = now
    entry.upSince = null
    if (gap > MISS_LIFE_MS) {
      entry.tryingSince = now
      entry.asks = 0
    }
    entry.asks++
    if (entry.asks >= PATIENCE_ASKS && now - entry.tryingSince >= PATIENCE_MS) {
      entry.missedAt = now
      this.hold(entry)
      return
    }
    const window = entry.level > 0 ? RETURN_WINDOW_MS : WINDOW_MS
    const networkDown =
      reach === 'offline' ||
      gap > ASK_GAP_MS ||
      now - (this.troubled.get(identity.userId) ?? Number.NEGATIVE_INFINITY) < TROUBLE_MS
    if (networkDown) {
      entry.windowAt = now
      return
    }
    if (now - entry.windowAt < window) {
      return
    }
    entry.misses = now - entry.missedAt > MISS_LIFE_MS ? 1 : entry.misses + 1
    entry.windowAt = now
    entry.missedAt = now
    if (reach === 'blocked' || entry.level > 0 || entry.misses >= MISSES) {
      this.hold(entry)
    }
  }

  /** The forwarder named the computers it holds. */
  seen(isConnected: (identity: RelayIdentity) => boolean): void {
    const now = this.now()
    for (const [key, entry] of this.entries) {
      if (!isConnected(entry.identity)) {
        entry.upSince = null
        if (now - Math.max(entry.askedAt, entry.heldUntil) > FORGET_MS) {
          this.entries.delete(key)
        }
        continue
      }
      if (entry.upSince === null) {
        entry.upSince = now
        entry.misses = 0
      }
      // Losing it later starts a new window, not one from before it connected.
      entry.askedAt = now
      entry.windowAt = now
      entry.tryingSince = now
      entry.asks = 0
      if (now - entry.upSince >= SETTLED_MS) {
        this.entries.delete(key)
      }
    }
    for (const [userId, at] of this.troubled) {
      if (now - at >= TROUBLE_MS) {
        this.troubled.delete(userId)
      }
    }
  }

  private add(identity: RelayIdentity): Entry {
    const now = this.now()
    const entry: Entry = {
      identity: { userId: identity.userId, relayHostId: identity.relayHostId },
      askedAt: now,
      tryingSince: now,
      asks: 0,
      windowAt: now,
      misses: 0,
      missedAt: Number.NEGATIVE_INFINITY,
      level: 0,
      heldUntil: 0,
      reason: 'unreachable',
      early: false,
      upSince: null
    }
    this.entries.set(keyOf(identity), entry)
    return entry
  }

  private hold(entry: Entry): void {
    const now = this.now()
    const missing = new Set(
      [...this.entries.values()]
        .filter(({ missedAt }) => now - missedAt < CROWD_MS)
        .map(({ identity }) => identity.userId)
    )
    const crowd = missing.size >= CROWD_ACCOUNTS
    entry.heldUntil = now + HOLD_MS[crowd ? 0 : Math.min(entry.level, HOLD_MS.length - 1)]!
    entry.reason = crowd ? 'crowd' : 'unreachable'
    entry.misses = 0
    if (!crowd) {
      entry.level++
    }
    console.warn(
      JSON.stringify({
        event: 'apimes_relay_route_computer_held',
        reason: entry.reason,
        minutes: (entry.heldUntil - now) / MINUTE
      })
    )
  }
}
