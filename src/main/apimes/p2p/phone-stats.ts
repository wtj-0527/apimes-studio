import { addBytes, connected, increment, LinkBatches, peerCounters } from './link-stats'
import type { AuthenticatedMobileSocket } from '../../runtime/rpc/mobile/mobile-socket-wiring'
import { offeredReach } from '#shared/apimes/p2p/attempt-evidence'
import { startSpan } from '../../observability/tracer'
import type { DeviceEntry } from '../../runtime/rpc/server/pairing/device-entry'

type Route = 'lan' | 'relay' | 'p2p'
type Platform = 'ios' | 'android' | 'unknown'
type Kind = 'session' | 'download'

function counters() {
  const platform = () => ({ attempts: 0, connected: 0 })
  return {
    ...peerCounters(),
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
  // Before the channel opens, `lost` is the page giving up on reaching the phone.
  if (reason === 'timeout' || reason === 'lost' || performance.now() >= deadline) {
    return 'connect_timeout'
  }
  return reason === 'closed' ? 'other' : reason
}
// Local trace only: categories, never an address or a device.
function tracePhone(attributes: Record<string, string | number>) {
  startSpan('p2p.phone', { kind: 'server', attributes }).end()
}
export class PhoneStats {
  private links = new Map<string, { phone: string; route: Route; platform: Platform }>()
  private batches = new LinkBatches(() => ({ session: counters(), download: counters() }))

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
      this.batches.update((batch) => apply(batch[kind]))
    }
    update((c) => {
      started = performance.now()
      c.attempts = increment(c.attempts)
      const p = c.by_phone[platform]
      p.attempts = increment(p.attempts)
    })
    const trace = (step: string, more: Record<string, string> = {}) =>
      tracePhone({ kind, platform, step, ms: Math.round(performance.now() - started), ...more })
    return {
      answered(offer: string, answer: string) {
        trace('answered', { phone: offeredReach(offer), computer: offeredReach(answer) })
      },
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
        trace('connected')
        update((c) => {
          connected(c, started)
          const p = c.by_phone[platform]
          p.connected = increment(p.connected)
        })
      },
      bytes(n: number) {
        if (state === 'open' && Number.isSafeInteger(n) && n > 0) {
          update((c) => {
            addBytes(c, n)
          })
        }
      },
      end(reason: EndReason = 'closed') {
        if (state === 'ended') {
          return
        }
        trace(state === 'opening' ? 'failed' : 'closed', {
          reason,
          gathered: gatherTimeout ? 'no' : 'yes'
        })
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
    return { phone_routes, p2p: this.batches.snapshot() }
  }
  acknowledge(id: string | undefined) {
    this.batches.acknowledge(id)
  }
}
export type Attempt = ReturnType<PhoneStats['start']>
export const phoneStats = new PhoneStats()
