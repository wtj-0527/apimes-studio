import type { RelayIdentity } from '../credentials/credential-store.js'
import type { HostSessionRegistry } from '../connections/host-session-registry.js'
import { DRAINED } from '../connections/host-session-close.js'
import type { RelayRoute } from './relay-route.js'

export const placementKey = ({ userId, relayHostId }: RelayIdentity) => `${userId}\0${relayHostId}`
const batchSize = 8
const reservationMs = 15_000
const retryMs = 60_000

export class PlacementMigration {
  private readonly invited = new Map<string, number>()
  private readonly held = new Map<string, number>()
  private departures = 0

  constructor(private readonly now: () => number) {}

  hold(key: string) {
    this.held.set(key, this.now() + retryMs)
  }

  eligible(key: string) {
    return (this.held.get(key) ?? 0) <= this.now()
  }

  depart() {
    return this.departures++ < batchSize
  }

  review(sessions: HostSessionRegistry, route: RelayRoute, move: (host: RelayIdentity) => boolean) {
    this.departures = 0
    const now = this.now()
    let available = route.node ? route.node.capacity - route.activeHosts : Infinity
    for (const [key, until] of this.held) {
      if (until <= now) {
        this.held.delete(key)
      }
    }
    for (const [key, at] of this.invited) {
      if (now - at >= retryMs) {
        this.invited.delete(key)
      } else if (now - at < reservationMs) {
        available--
      }
    }
    if (route.node) {
      available = Math.min(batchSize, available)
    }
    sessions.reviewSessions(({ state, identity, relayHostId }) => {
      if (state !== 'active') {
        return null
      }
      const host = { userId: identity.sub, relayHostId }
      const key = placementKey(host)
      if (route.isPlaced(host)) {
        return { ...DRAINED, sendDrainFirst: true }
      }
      if (available <= 0 || this.invited.has(key) || !move(host)) {
        return null
      }
      if (route.node) {
        this.invited.set(key, now)
        available--
      }
      return { ...DRAINED, sendDrainFirst: true }
    })
  }
}
