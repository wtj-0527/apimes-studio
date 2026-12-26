import { afterEach, expect, it, vi } from 'vitest'
import { DesktopPath, resumeSecret, type Carrier } from './desktop-path'
import { DesktopDelivery } from './desktop-delivery'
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
