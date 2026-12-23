import { expect, it } from 'vitest'
import { DesktopStats } from './desktop-stats'

it('counts only authenticated routes and attributes traffic and peer loss once', () => {
  const stats = new DesktopStats()
  const direct = stats.dial()
  direct.authenticated('direct')
  direct.directBytes('好')
  direct.directBytes(new Uint8Array(4))
  const peer = stats.dial()
  peer.startPeer()
  peer.channel.bytes(17)
  peer.authenticated('peer')
  peer.channel.bytes(12)
  peer.finish(true)
  peer.finish(true)
  const cooldown = stats.dial()
  cooldown.authenticated('relay')
  cooldown.directBytes('ignored')
  expect(stats.snapshot()).toMatchObject({
    failed: 0,
    direct: { connected: 1, bytes: 7 },
    peer: { attempts: 1, connected: 1, bytes: 12, dropped: 1, connect_ms: { count: 1 } },
    relay: { connected: 1 }
  })
})

it('separates peer fallback, cancellation and a failed dial', () => {
  const stats = new DesktopStats()
  const fallback = stats.dial()
  fallback.startPeer()
  fallback.peerFailed('connect_timeout')
  fallback.authenticated('relay')
  const cancelled = stats.dial()
  cancelled.startPeer()
  cancelled.finish(false)
  cancelled.peerFailed('other')
  cancelled.finish(true)
  const failed = stats.dial()
  failed.startPeer()
  failed.channel.gatherExpired()
  failed.peerFailed('other')
  failed.finish(true)
  expect(stats.snapshot()).toMatchObject({
    failed: 1,
    relay: { connected: 1 },
    peer: {
      attempts: 3,
      connected: 0,
      dropped: 0,
      failed: { unsupported: 0, busy: 0, gather_timeout: 1, connect_timeout: 1, other: 0 }
    }
  })
})
