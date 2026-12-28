import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DesktopPath, resumeSecret, type Carrier } from '#shared/apimes/link-path/desktop-path'
import { DesktopDelivery } from '#shared/apimes/link-path/desktop-delivery'
import type { DesktopRoute } from '../../../shared/apimes/desktop-remote'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] })
})
afterEach(() => {
  vi.useRealTimers()
})
const minute = 60000

// An ordered reliable link that retries at doubling intervals of at most 3 seconds.
function link(route: DesktopRoute, retry: number, latency: number) {
  const secret = resumeSecret()
  const started = performance.now()
  const now = () => performance.now() - started
  const state = { from: Infinity, to: Infinity, live: true, muted: '' }
  const lost: { side: string; at: number }[] = []
  const suspected: number[] = []
  const received: string[] = []
  function wire(side: string, deliver: (value: string) => void) {
    let ready = 0
    return (value: string) => {
      let at = Math.max(now(), ready)
      const blocked = (time: number) => time >= state.from && time < state.to
      if (state.muted === side || (blocked(at) && state.to === Infinity)) {
        return
      }
      for (let wait = retry; blocked(at); wait = Math.min(3000, wait * 2)) {
        at += wait
      }
      ready = at
      setTimeout(() => deliver(value), at + latency - now())
    }
  }
  function endpoint(side: 'host' | 'device') {
    return new DesktopPath(
      side,
      'session',
      secret,
      new DesktopDelivery(
        side,
        (body) => received.push(String(body)),
        () => {}
      ),
      {
        online: () => state.live,
        live: () => state.live,
        active: () => {},
        expire: () => {},
        suspect: () => suspected.push(now()),
        lost: () => lost.push({ side, at: now() })
      }
    )
  }
  const device = endpoint('device')
  const host = endpoint('host')
  const base = { route, transcript: resumeSecret(), busy: () => false, close: () => {} }
  const client: Carrier = { ...base, send: wire('device', (v) => host.receive(server, v)) }
  const server: Carrier = { ...base, send: wire('host', (v) => device.receive(client, v)) }
  device.propose(client)
  return {
    device,
    host,
    client,
    state,
    lost,
    suspected,
    received,
    now,
    close: () => {
      device.close()
      host.close()
    }
  }
}

it.each<[DesktopRoute, number, number]>([
  ['direct', 200, 2],
  ['direct', 285, 2],
  ['direct', 660, 75],
  ['peer', 400, 20],
  ['peer', 660, 75],
  ['peer', 1990, 75],
  ['relay', 285, 40],
  ['relay', 660, 75]
])('keeps a %s link that retries after %ims through a 2s outage', async (route, retry, latency) => {
  for (let phase = 0; phase < 2400; phase += 50) {
    const path = link(route, retry, latency)
    path.state.from = 20000 + phase
    path.state.to = path.state.from + 2000
    await vi.advanceTimersByTimeAsync(minute)
    expect(path.lost, `outage at ${phase}ms`).toEqual([])
    path.device.delivery.send('"after"')
    await vi.advanceTimersByTimeAsync(1000)
    expect(path.received).toEqual(['"after"'])
    path.close()
  }
})

it.each<[DesktopRoute, number, number]>([
  ['direct', 2, 7050],
  ['peer', 20, 8800],
  ['relay', 40, 9100],
  ['relay', 1000, 15000]
])('finds a dead %s link with %ims latency within %ims', async (route, latency, limit) => {
  for (let phase = 0; phase < 2400; phase += 50) {
    const path = link(route, 300, latency)
    path.state.from = 20000 + phase
    await vi.advanceTimersByTimeAsync(minute)
    expect(path.lost.map(({ side }) => side).toSorted()).toEqual(['device', 'host'])
    for (const { at } of path.lost) {
      expect(at - path.state.from).toBeLessThanOrEqual(limit + 2 * latency)
    }
    if (latency < 100) {
      expect(path.suspected[0]! - path.state.from).toBeLessThanOrEqual(4600)
    }
    path.close()
  }
})

it('finds a dead peer quickly even after its first answer was delayed', async () => {
  const path = link('peer', 660, 75)
  path.state.from = 1500
  path.state.to = 3500
  await vi.advanceTimersByTimeAsync(12000)
  expect(path.lost).toEqual([])
  path.state.from = path.now()
  path.state.to = Infinity
  await vi.advanceTimersByTimeAsync(minute)
  expect(path.lost).toHaveLength(2)
  expect(path.lost[1]!.at - path.state.from).toBeLessThanOrEqual(9700)
  path.close()
})

it('counts acknowledged writes but not other inbound traffic', async () => {
  const path = link('direct', 300, 2)
  await vi.advanceTimersByTimeAsync(3000)
  const answer = path.client.send
  path.client.send = (value) => {
    if (!value.includes('"ping"')) {
      answer(value)
    }
  }
  for (let i = 0; i < 20; i++) {
    path.device.delivery.send(JSON.stringify(`write ${i}`))
    await vi.advanceTimersByTimeAsync(1000)
  }
  expect(path.lost).toEqual([])
  const stopped = path.now()
  for (let i = 0; i < 20; i++) {
    path.host.delivery.send(JSON.stringify(`event ${i}`))
    await vi.advanceTimersByTimeAsync(500)
  }
  expect(path.lost[0]!.side).toBe('device')
  expect(path.lost[0]!.at - stopped).toBeLessThanOrEqual(7050)
  path.close()
})

it('ignores answers to another challenge and answers after authorization ends', async () => {
  const path = link('direct', 300, 2)
  await vi.advanceTimersByTimeAsync(1000)
  path.state.muted = 'device'
  for (let i = 0; i < 18; i++) {
    path.device.receive(path.client, JSON.stringify({ type: 'pong', id: resumeSecret() }))
    await vi.advanceTimersByTimeAsync(500)
  }
  expect(path.lost.some(({ side }) => side === 'device')).toBe(true)
  path.close()
  const expired = link('direct', 300, 500)
  await vi.advanceTimersByTimeAsync(4500)
  expired.state.live = false
  await vi.advanceTimersByTimeAsync(3000)
  expect(expired.device.active).toBeUndefined()
  expired.close()
})

it('reads the answers queued during a stall before giving up', async () => {
  const path = link('direct', 300, 2)
  await vi.advanceTimersByTimeAsync(2000)
  path.state.from = path.now()
  await vi.advanceTimersByTimeAsync(3000)
  const clock = performance.now.bind(performance)
  const skipped = vi.spyOn(performance, 'now').mockImplementation(() => clock() + 30000)
  await vi.advanceTimersByTimeAsync(4900)
  expect(path.lost).toEqual([])
  await vi.advanceTimersByTimeAsync(3000)
  expect(path.lost).toHaveLength(2)
  skipped.mockRestore()
  path.close()
})

it.each<DesktopRoute>(['direct', 'peer', 'relay'])(
  'gives up a dead %s link 2s after the network moved and keeps one that answers late',
  async (route) => {
    const path = link(route, 300, 20)
    await vi.advanceTimersByTimeAsync(20100)
    path.device.heartbeat.probe()
    path.host.heartbeat.probe()
    await vi.advanceTimersByTimeAsync(5000)
    expect(path.lost).toEqual([])
    path.state.from = path.now()
    path.state.to = path.now() + 800
    path.device.heartbeat.probe()
    await vi.advanceTimersByTimeAsync(5000)
    expect(path.lost).toEqual([])
    path.state.from = path.now()
    path.state.to = Infinity
    path.device.heartbeat.probe()
    path.host.heartbeat.probe()
    await vi.advanceTimersByTimeAsync(2000)
    expect(path.lost).toHaveLength(2)
    path.close()
  }
)

// A busy link answers late. Closing it would cut off a transfer that is still moving.
it.each([
  ['keeps a link whose data still arrives', 200, 2500, 0],
  ['does not trust data that was already buffered', 20, 400, 1]
])('%s after the network moved', async (_, every, until, losses) => {
  const path = link('relay', 300, 20)
  await vi.advanceTimersByTimeAsync(20100)
  path.client.send = () => {}
  path.device.heartbeat.probe()
  for (let at = 0; at < until; at += every) {
    path.host.delivery.send(JSON.stringify('x'))
    await vi.advanceTimersByTimeAsync(every)
  }
  await vi.advanceTimersByTimeAsync(Math.max(0, 2100 - until))
  expect(path.lost).toHaveLength(losses)
  path.close()
})
it('does not trust buffered data that a stall kept unread', async () => {
  const path = link('relay', 300, 20)
  await vi.advanceTimersByTimeAsync(20100)
  path.client.send = () => {}
  path.device.heartbeat.probe()
  const clock = performance.now.bind(performance)
  vi.spyOn(performance, 'now').mockImplementation(() => clock() + 700)
  await vi.advanceTimersByTimeAsync(100)
  path.host.delivery.send(JSON.stringify('x'))
  await vi.advanceTimersByTimeAsync(1950)
  expect(path.lost.map(({ side }) => side)).toEqual(['device'])
  vi.restoreAllMocks()
  path.close()
})
