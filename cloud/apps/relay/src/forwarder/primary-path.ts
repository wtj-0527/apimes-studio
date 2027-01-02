import type { HostSession, HostSessionRegistry } from '../connections/host-session-registry.js'
import type { WebSocket } from 'ws'
import { placementKey } from './placement-migration.js'
import type { RelayIdentity } from '../credentials/credential-store.js'
import { FORWARDER_TIMING } from './forwarder-protocol.js'

export class PrimaryPath {
  private readonly direct = new WeakSet<WebSocket>()
  private readonly success = new WeakMap<
    HostSession,
    { at: number; revision: number; control: WebSocket; phone: WebSocket; connId: string }
  >()
  private sessions?: HostSessionRegistry
  private revision = -1
  private readonly versions = new Set(process.env.APIMES_STUDIO_RELAY_VERIFIED_CLIENTS?.split(',').filter(Boolean))
  private readonly capacity = Number(process.env.APIMES_STUDIO_RELAY_FALLBACK_CAPACITY)
  private readonly enabled = process.env.APIMES_STUDIO_RELAY_FALLBACK_ENABLED === '1'
  attach(sessions: HostSessionRegistry) {
    this.sessions = sessions
  }
  phone(phone: WebSocket) {
    if (this.enabled) {
      this.direct.add(phone)
    }
  }
  policy(revision: number) {
    this.revision = revision
  }
  forwarded(session: HostSession, phone: WebSocket, connId: string) {
    if (!this.enabled || !this.direct.has(phone) || !session.socket || !this.versions.has(session.appVersion)) {
      return
    }
    const prev = this.success.get(session)
    if (prev?.phone === phone && prev.revision === this.revision && prev.control === session.socket) {
      prev.at = Date.now()
    } else {
      this.success.set(session, {
        at: Date.now(),
        revision: this.revision,
        control: session.socket,
        phone,
        connId
      })
    }
  }
  snapshot(paused: boolean) {
    const sessions = this.sessions
    if (
      !this.enabled ||
      paused ||
      !Number.isSafeInteger(this.capacity) ||
      this.capacity <= 0 ||
      !sessions ||
      sessions.isDraining()
    ) {
      return
    }
    const verified = new Map<string, number>()
    let used = 0
    sessions.reviewSessions((session) => {
      used++
      const s = this.success.get(session)
      if (
        s &&
        s.revision === this.revision &&
        session.state === 'active' &&
        s.control === session.socket &&
        s.phone.readyState === 1 &&
        s.control.readyState === 1 &&
        session.activeSplices.has(s.connId) &&
        this.versions.has(session.appVersion)
      ) {
        verified.set(placementKey({ userId: session.identity.sub, relayHostId: session.relayHostId }), s.at)
      }
      return null
    })
    return (hosts: RelayIdentity[]) => {
      if (!verified.size || this.capacity - used < Math.max(1, hosts.length)) {
        return
      }
      let at = Math.max(...verified.values())
      for (const host of hosts) {
        at = Math.min(at, verified.get(placementKey(host)) ?? 0)
      }
      return { available: this.capacity - used, until: at + FORWARDER_TIMING.unhealthyMs }
    }
  }
}
