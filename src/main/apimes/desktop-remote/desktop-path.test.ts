import { afterEach, expect, it, vi } from 'vitest'
import { DesktopPath, resumeSecret, type Carrier } from '#shared/apimes/link-path/desktop-path'
import { DesktopDelivery } from '#shared/apimes/link-path/desktop-delivery'
import type { DesktopRoute } from '../../../shared/apimes/desktop-remote'
const dispose = new Set<DesktopPath>()
afterEach(() => {
  for (const link of dispose) {
    link.close()
  }
  dispose.clear()
  vi.useRealTimers()
})
function pair() {
  const key = resumeSecret()
  const writes: string[] = []
  const state = { online: true, expired: false }
  function endpoint(side: 'host' | 'device') {
    const channel = new DesktopPath(
      side,
      'grant:session',
      key,
      new DesktopDelivery(
        side,
        (b) => writes.push(String(b)),
        () => {
          throw new Error('send')
        }
      ),
      {
        online: () => state.online,
        live: () => true,
        active: () => {},
        lost: () => {},
        expire: () => {
          state.expired = true
        },
        suspect: () => {}
      }
    )
    dispose.add(channel)
    return channel
  }
  const client = endpoint('device')
  const host = endpoint('host')
  function offer(route: DesktopRoute) {
    const transcript = resumeSecret()
    const frames: (() => void)[] = []
    let closed = false
    const device: Carrier = {
      transcript,
      route,
      send: (value) => frames.push(() => host.receive(server, value)),
      busy: () => false,
      close: () => {
        closed = true
      }
    }
    const server: Carrier = {
      ...device,
      send: (value) => frames.push(() => client.receive(device, value))
    }
    client.propose(device)
    return {
      device,
      server,
      frames,
      closed: () => closed,
      drain: () => {
        while (frames.length) {
          frames.shift()!()
        }
      }
    }
  }
  return { client, host, offer, writes, state }
}
it('keeps the original path until commit and recovers a lost commit receipt', () => {
  const { client, host, offer, writes } = pair()
  const old = offer('direct')
  old.drain()
  const candidate = offer('peer')
  candidate.frames.shift()!()
  expect(old.closed()).toBe(false)
  candidate.frames.shift()!()
  candidate.frames.shift()!()
  expect(host.active).toBe(candidate.server)
  expect(old.closed()).toBe(false)
  client.drop(candidate.device)
  host.drop(candidate.server)
  const replacement = offer('relay')
  replacement.drain()
  candidate.drain()
  expect(client.active).toBe(replacement.device)
  client.delivery.send('{"id":"op","method":"save"}')
  replacement.drain()
  expect(writes).toHaveLength(1)
})
it('rejects another session and disallows migration during grace', () => {
  const first = pair()
  const second = pair()
  const path = first.offer('peer')
  path.drain()
  const rogue = second.offer('direct')
  first.host.receive(
    rogue.server,
    JSON.stringify({ type: 'bind', epoch: 2, proof: resumeSecret() })
  )
  expect(rogue.closed()).toBe(true)
  expect(first.host.active).toBe(path.server)
  first.state.online = false
  expect(() => first.offer('relay')).toThrow('invalid_candidate')
  expect(path.closed()).toBe(false)
})
it('retains a disconnected generation for at most 90 seconds', () => {
  vi.useFakeTimers()
  const { client, offer, state } = pair()
  const path = offer('relay')
  path.drain()
  client.drop(path.device)
  vi.advanceTimersByTime(89999)
  expect(state.expired).toBe(false)
  vi.advanceTimersByTime(1)
  expect(state.expired).toBe(true)
})
it('invalidates a disabled candidate even if the ready frame is already in flight', () => {
  const { client, host, offer } = pair()
  const active = offer('relay')
  active.drain()
  const candidate = offer('peer')
  candidate.frames.shift()!()
  client.restrict(['relay'])
  candidate.drain()
  expect(candidate.closed()).toBe(true)
  expect(client.active).toBe(active.device)
  expect(host.active).toBe(active.server)
})
it('ignores inbound traffic and unsolicited replies on a one-way black hole', () => {
  vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] })
  const { client, offer } = pair()
  const current = offer('direct')
  current.drain()
  vi.advanceTimersByTime(2000)
  current.frames.shift()!()
  vi.advanceTimersByTime(1100)
  current.frames[0]!()
  client.receive(current.device, JSON.stringify({ type: 'pong', id: 'stale' }))
  vi.advanceTimersByTime(3900)
  expect(client.recovering).toBe(true)
})

it('keeps the active path when ordered traffic drains after a burst loss', () => {
  vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] })
  const { client, host, offer } = pair()
  const current = offer('direct')
  current.drain()
  vi.advanceTimersByTime(2000)
  vi.advanceTimersByTime(3200)
  current.drain()
  expect(client.active).toBe(current.device)
  expect(host.active).toBe(current.server)
})
it('rate limits late bind frames in a time window', () => {
  const { client, host, offer } = pair()
  const active = offer('direct')
  active.drain()
  for (let i = 0; i < 4; i++) {
    host.receive(active.server, JSON.stringify({ type: 'bind', epoch: 99, proof: 'invalid' }))
  }
  expect(host.active).toBe(active.server)
  client.close()
  host.close()
})
it('closes after six binds in ten seconds but permits spaced binds', () => {
  const first = pair()
  const active = first.offer('direct')
  active.drain()
  for (let i = 0; i < 6; i++) {
    first.host.receive(active.server, JSON.stringify({ type: 'bind', epoch: 99, proof: 'invalid' }))
  }
  expect(active.closed()).toBe(true)
  const spaced = pair()
  let now = 0
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => now)
  const route = spaced.offer('direct')
  route.drain()
  for (let i = 0; i < 20; i++) {
    spaced.host.receive(route.server, JSON.stringify({ type: 'bind', epoch: 99, proof: 'invalid' }))
    now += 11000
  }
  expect(route.closed()).toBe(false)
  clock.mockRestore()
})
