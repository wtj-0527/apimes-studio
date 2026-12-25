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

it('splits concurrent links across retries and ends accounting on fallback and suspend', () => {
  let now = 0
  const stats = new DesktopStats(() => now)
  const peer = stats.dial()
  peer.startPeer()
  peer.roundTrip(999)
  now = 10
  peer.authenticated('peer')
  peer.roundTrip(4.7)
  peer.roundTrip(2)
  const direct = stats.dial()
  now = 20
  direct.authenticated('direct')
  direct.roundTrip(1)
  now = 50
  const first = stats.snapshot()!
  now = 60
  peer.finish(true)
  peer.roundTrip(999)
  const relay = stats.dial()
  relay.authenticated('relay')
  relay.roundTrip(31)
  now = 80
  expect(stats.snapshot()).toBe(first)
  expect(first).toMatchObject({
    peer: { open_ms: 40, rtt_count: 2, rtt_sum: 7, rtt_max: 5 },
    direct: { open_ms: 30, rtt_count: 1, rtt_sum: 1, rtt_max: 1 },
    relay: { open_ms: 0, rtt_count: 0, rtt_sum: 0, rtt_max: 0 }
  })
  stats.acknowledge(first.batch_id)
  now = 100
  const second = stats.snapshot()!
  expect(second).toMatchObject({
    peer: { open_ms: 10, dropped: 1, rtt_count: 0 },
    direct: { open_ms: 50, connected: 0 },
    relay: { open_ms: 40, rtt_count: 1, rtt_sum: 31, rtt_max: 31 }
  })
  stats.acknowledge(second.batch_id)
  // DesktopSession.suspend closes all controls synchronously.
  now = 110
  relay.finish(false)
  direct.finish(false)
  now += 3600000
  const resumed = stats.dial()
  resumed.authenticated('direct')
  now += 15
  expect(stats.snapshot()).toMatchObject({ direct: { open_ms: 25 }, relay: { open_ms: 10 } })
})

it('excludes idle heartbeat intervals from the first active batch', () => {
  let now = 0
  const stats = new DesktopStats(() => now)
  for (let beat = 0; beat < 12; beat++) {
    now += 300_000
    expect(stats.snapshot()).toBeUndefined()
  }
  now += 120_000
  stats.dial().authenticated('direct')
  now += 180_000
  expect(stats.snapshot()).toMatchObject({
    span_ms: 300_000,
    direct: { connected: 1, open_ms: 180_000 }
  })
})
