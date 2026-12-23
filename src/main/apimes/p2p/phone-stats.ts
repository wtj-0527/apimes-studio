import { randomUUID } from 'node:crypto'
import type { AuthenticatedMobileSocket } from '../../runtime/rpc/mobile/mobile-socket-wiring'
import type { DeviceEntry } from '../../runtime/rpc/server/pairing/device-entry'

type Route = 'lan' | 'relay' | 'p2p'
type Platform = 'ios' | 'android' | 'unknown'
type Kind = 'session' | 'download'

function counters() {
  const platform = () => ({ attempts: 0, connected: 0 })
  return {
    attempts: 0,
    connected: 0,
    dropped: 0,
    bytes: 0,
    failed: { unsupported: 0, busy: 0, gather_timeout: 0, connect_timeout: 0, other: 0 },
    connect_ms: { count: 0, sum: 0, max: 0 },
    by_phone: { ios: platform(), android: platform(), unknown: platform() }
  }
}
type Counters = ReturnType<typeof counters>
type Failure = keyof Counters['failed']
type EndReason = Failure | 'closed' | 'lost' | 'timeout'
function failure(reason: EndReason, gatherTimeout: boolean, deadline: number): Failure {
  if (gatherTimeout) {
    return 'gather_timeout'
  }
  if (reason === 'timeout' || performance.now() >= deadline) {
    return 'connect_timeout'
  }
  return reason === 'lost' || reason === 'closed' ? 'other' : reason
}
type Batch = Record<Kind, Counters> & { batch_id: string }
const increment = (n: number) => Math.min(1_000_000, n + 1)

export class PhoneStats {
  private links = new Map<string, { phone: string; route: Route; platform: Platform }>()
  private pending?: Batch
  private current?: Record<Kind, Counters>

  authenticated(
    {
      device,
      connectionId,
      transport
    }: Pick<AuthenticatedMobileSocket, 'device' | 'connectionId' | 'transport'>,
    lookup: () => DeviceEntry | null
  ) {
    try {
      if (
        device.scope !== 'mobile' ||
        (transport.transport === 'direct' && transport.hasUpgradeOrigin)
      ) {
        return
      }
      const entry = lookup()
      if (entry?.ephemeral || entry?.delegatedBrowser) {
        return
      }
      const push = entry?.pushRegistration
      this.links.set(connectionId, {
        phone: entry?.phoneInstallId ?? device.deviceId,
        route: transport.transport === 'relay' ? 'relay' : transport.peerDeviceId ? 'p2p' : 'lan',
        platform: push ? (push.android ? 'android' : 'ios') : 'unknown'
      })
    } catch {
      /* Telemetry must never interrupt authentication. */
    }
  }

  closed(connection: string) {
    this.links.delete(connection)
  }

  start(kind: Kind, connection: string) {
    const platform = this.links.get(connection)?.platform ?? 'unknown'
    let started = 0
    let gatherTimeout = false
    let connectDeadline = Infinity
    let state: 'opening' | 'open' | 'ended' = 'opening'
    const update = (apply: (c: Counters) => void) => {
      try {
        this.current ??= { session: counters(), download: counters() }
        apply(this.current[kind])
      } catch {
        /* Ignore counter failures. */
      }
    }
    update((c) => {
      started = performance.now()
      c.attempts = increment(c.attempts)
      const p = c.by_phone[platform]
      p.attempts = increment(p.attempts)
    })
    return {
      downloadAnswered(complete: boolean) {
        // PeerDownloads closes unanswered channels six seconds after receiving the answer.
        gatherTimeout = !complete
        try {
          connectDeadline = performance.now() + 6000
        } catch {
          /* Keep the explicit timeout only. */
        }
      },
      gatherExpired() {
        gatherTimeout = true
      },
      connected() {
        if (state !== 'opening') {
          return
        }
        state = 'open'
        update((c) => {
          c.connected = increment(c.connected)
          const p = c.by_phone[platform]
          p.connected = increment(p.connected)
          const ms = c.connect_ms
          if (ms.count < 1_000_000) {
            const elapsed = Math.min(600000, Math.max(0, Math.round(performance.now() - started)))
            ms.count++
            ms.sum += elapsed
            ms.max = Math.max(ms.max, elapsed)
          }
        })
      },
      bytes(n: number) {
        if (state === 'open' && Number.isSafeInteger(n) && n > 0) {
          update((c) => {
            c.bytes = Math.min(2 ** 40, c.bytes + n)
          })
        }
      },
      end(reason: EndReason = 'closed') {
        if (state === 'ended') {
          return
        }
        // The download lifetime also bounds healthy transfers. Session timeouts enforce authentication.
        const expired = kind === 'download' && reason === 'timeout'
        if (state === 'opening' || reason === 'lost' || (reason === 'timeout' && !expired)) {
          update((c) => {
            if (state === 'opening') {
              const key = expired
                ? 'connect_timeout'
                : failure(reason, gatherTimeout, connectDeadline)
              c.failed[key] = increment(c.failed[key])
            } else {
              c.dropped = increment(c.dropped)
            }
          })
        }
        state = 'ended'
      }
    }
  }

  snapshot() {
    const phone_routes = { lan: 0, p2p: 0, relay: 0 }
    // Authentication order breaks ties while the previous transport drains.
    const latest = new Map<string, Route>()
    for (const link of this.links.values()) {
      latest.set(link.phone, link.route)
    }
    for (const route of latest.values()) {
      phone_routes[route] = Math.min(10000, phone_routes[route] + 1)
    }
    if (!this.pending && this.current) {
      this.pending = { batch_id: randomUUID(), ...this.current }
      this.current = undefined
    }
    return { phone_routes, p2p: this.pending }
  }

  acknowledge(id: string | undefined) {
    if (this.pending?.batch_id === id) {
      this.pending = undefined
    }
  }
}
export type Attempt = ReturnType<PhoneStats['start']>
export const phoneStats = new PhoneStats()
