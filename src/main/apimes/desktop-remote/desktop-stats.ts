import type { DesktopRoute } from '../../../shared/apimes/desktop-remote'
import {
  addBytes,
  connected,
  increment,
  LinkBatches,
  peerCounters,
  type PeerCounters
} from '../p2p/link-stats'

function counters() {
  return {
    failed: 0,
    direct: { connected: 0, bytes: 0 },
    peer: peerCounters(),
    relay: { connected: 0 }
  }
}

export class DesktopStats extends LinkBatches<ReturnType<typeof counters>> {
  constructor() {
    super(counters)
  }

  dial() {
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
        trying = false
        this.update((c) => {
          if (selected === 'peer') {
            connected(c.peer, started)
          } else {
            c[selected].connected = increment(c[selected].connected)
          }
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
        ended = true
      }
    }
  }
}
export const desktopStats = new DesktopStats()
