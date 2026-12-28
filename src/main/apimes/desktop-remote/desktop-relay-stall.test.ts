import type WebSocket from 'ws'
import { afterEach, expect, it, vi } from 'vitest'
import { socketCarrier } from '#shared/apimes/link-path/desktop-carrier'
import { DesktopDelivery } from '#shared/apimes/link-path/desktop-delivery'
import { DesktopPath, resumeSecret, type Carrier } from '#shared/apimes/link-path/desktop-path'
import { DesktopRelayLanes } from './desktop-relay-lanes'

type End = {
  lanes: DesktopRelayLanes
  carrier: Carrier
  path: DesktopPath
  peer?: End
  stall: (ms: number) => void
}
let stop = () => {}
afterEach(() => {
  stop()
  vi.useRealTimers()
})

// Real lanes with their credits, and a relay that forwards at a fixed rate.
function relay(mbps: number, latency: number) {
  vi.useFakeTimers({
    toFake: ['performance', 'setTimeout', 'clearTimeout', 'setImmediate', 'clearImmediate']
  })
  const secret = resumeSecret()
  const failures: string[] = []
  const fail = (reason: string) => () => {
    failures.push(reason)
  }
  const received: number[] = []
  function end(side: 'host' | 'device') {
    let busy = 0
    let held: (() => void)[] | undefined
    const socket = {
      bufferedAmount: 0,
      send(bytes: Buffer) {
        const now = performance.now()
        busy = Math.max(busy, now + 10) + (bytes.length * 8) / (mbps * 1000)
        setTimeout(() => lanes.credit(), busy + 10 - now)
        const arrive = () => link.peer?.lanes.receive(bytes)
        setTimeout(() => (held ? held.push(arrive) : arrive()), busy + latency - now)
      }
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the lanes only read bufferedAmount and call send.
    const lanes = new DesktopRelayLanes(() => socket as unknown as WebSocket, fail('lanes'))
    lanes.lane(0)
    const lane = lanes.lane(1)
    const carrier = socketCarrier('relay', 'relay', lane, (v) => lane.send(v), lanes.full)
    const path = new DesktopPath(
      side,
      'session',
      secret,
      new DesktopDelivery(side, (body) => received.push(body.length), fail('delivery')),
      {
        online: () => true,
        live: () => true,
        active: () => {},
        lost: fail('lost'),
        expire: fail('expired'),
        suspect: () => {}
      }
    )
    lane.onmessage = ({ data }) => path.receive(carrier, String(data))
    const link: End = {
      lanes,
      carrier,
      path,
      // Everything this end sent stops for a while, then arrives in order.
      stall(ms: number) {
        held = []
        setTimeout(() => {
          const ready = held!
          held = undefined
          for (const deliver of ready) {
            deliver()
          }
        }, ms)
      }
    }
    return link
  }
  const device = end('device')
  const host = end('host')
  device.peer = host
  host.peer = device
  device.path.propose(device.carrier)
  stop = () => {
    device.path.close()
    host.path.close()
  }
  return { host, device, received, failures }
}

// Short stalls raise the limit on data in flight. A long one then cuts it to its floor.
it('keeps moving over a relay after short stalls and a long one', async () => {
  const stuck: string[] = []
  for (const mbps of [3, 20]) {
    for (let first = 300; first < 1500; first += 100) {
      const { host, received, failures } = relay(mbps, 250)
      await vi.advanceTimersByTimeAsync(1000)
      host.path.delivery.send(JSON.stringify('x'.repeat(1e6)))
      await vi.advanceTimersByTimeAsync(first)
      for (let i = 0; i < 4; i++) {
        host.stall(300)
        await vi.advanceTimersByTimeAsync(700)
      }
      host.stall(2500)
      await vi.advanceTimersByTimeAsync(20000)
      if (received.length !== 1 || failures.length) {
        stuck.push(`${mbps} Mbps, ${first} ms ${failures.join()}`)
      }
      stop()
      vi.useRealTimers()
    }
  }
  expect(stuck).toEqual([])
})

// Counting frames instead of bytes let only one message through in each round trip.
it('carries many small messages both ways over a relay with a long round trip', async () => {
  const { host, device, received, failures } = relay(3, 125)
  await vi.advanceTimersByTimeAsync(2000)
  for (let i = 0; i < 1000; i++) {
    host.path.delivery.send(JSON.stringify('x'.repeat(120)))
    device.path.delivery.send(JSON.stringify('x'.repeat(120)))
    await vi.advanceTimersByTimeAsync(5)
  }
  await vi.advanceTimersByTimeAsync(1000)
  expect([received.length, failures]).toEqual([2000, []])
})
