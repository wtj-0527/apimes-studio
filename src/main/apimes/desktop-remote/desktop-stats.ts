import type { DesktopRoute } from '../../../shared/apimes/desktop-remote'
import {
  addBytes,
  connected,
  increment,
  LinkBatches,
  peerCounters,
  type PeerCounters
} from '../p2p/link-stats'

function timing() {
  return { open_ms: 0, rtt_count: 0, rtt_sum: 0, rtt_max: 0 }
}

function counters() {
  return {
    span_ms: 0,
    failed: 0,
    direct: { connected: 0, bytes: 0, ...timing() },
    peer: { ...peerCounters(), ...timing() },
    relay: { connected: 0, ...timing() }
  }
}

export class DesktopStats extends LinkBatches<ReturnType<typeof counters>> {
  private readonly active = new Set<(cutoff: number) => void>()
  private previousCutoff: number

  constructor(private readonly now = () => performance.now()) {
    super(counters)
    this.previousCutoff = Math.floor(this.now())
  }

  override snapshot() {
    if (this.pending) {
      return this.pending
    }
    const cutoff = Math.floor(this.now())
    for (const flush of this.active) {
      flush(cutoff)
    }
    const batch = super.snapshot()
    if (batch) {
      batch.span_ms = cutoff - this.previousCutoff
    }
    this.previousCutoff = cutoff
    return batch
  }

  dial() {
    let since = 0
    const flush = (now: number) => {
      if (!route) {
        return
      }
      const selected = route
      if (now > since) {
        this.update((c) => {
          c[selected].open_ms += now - since
        })
        since = now
      }
    }
    let started = 0
    let trying = false
    let gatheringExpired = false
    let route: DesktopRoute | undefined
    let ended = false
    const peerFailed = (reason: keyof PeerCounters['failed']) => {
      if (!trying || ended) {
        return
      }
      trying = false
      const key = gatheringExpired ? 'gather_timeout' : reason
      this.update(({ peer }) => {
        peer.failed[key] = increment(peer.failed[key])
      })
    }
    return {
      startPeer: () => {
        trying = true
        this.update(({ peer }) => {
          peer.attempts = increment(peer.attempts)
          started = performance.now()
        })
      },
      // The data channel opens before authentication and can close during fallback.
      channel: {
        gatherExpired() {
          gatheringExpired = true
        },
        connected() {},
        answered() {},
        downloadAnswered() {},
        end() {},
        bytes: (n: number) => {
          if (route === 'peer' && !ended && n > 0) {
            this.update(({ peer }) => addBytes(peer, n))
          }
        }
      },
      peerFailed,
      authenticated: (selected: DesktopRoute) => {
        if (route || ended) {
          return
        }
        route = selected
        since = Math.floor(this.now())
        this.active.add(flush)
        trying = false
        this.update((c) => {
          if (selected === 'peer') {
            connected(c.peer, started)
          } else {
            c[selected].connected = increment(c[selected].connected)
          }
        })
      },
      roundTrip: (elapsed: number) => {
        if (!route || ended || !Number.isFinite(elapsed) || elapsed < 0) {
          return
        }
        const selected = route
        const ms = Math.round(elapsed)
        this.update((c) => {
          const t = c[selected]
          t.rtt_count++
          t.rtt_sum += ms
          t.rtt_max = Math.max(t.rtt_max, ms)
        })
      },
      directBytes: (frame: string | Uint8Array) => {
        if (route === 'direct' && !ended) {
          this.update(({ direct }) => addBytes(direct, Buffer.byteLength(frame)))
        }
      },
      finish: (failed: boolean) => {
        if (ended) {
          return
        }
        if (failed && !route) {
          peerFailed('other')
          this.update((c) => {
            c.failed = increment(c.failed)
          })
        } else if (failed && route === 'peer') {
          this.update(({ peer }) => {
            peer.dropped = increment(peer.dropped)
          })
        }
        flush(Math.floor(this.now()))
        this.active.delete(flush)
        ended = true
      }
    }
  }
}
export const desktopStats = new DesktopStats()
