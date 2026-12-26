import { afterEach, expect, it, vi } from 'vitest'
import type { DesktopRoute } from '../../../shared/apimes/desktop-remote'
import { clientPath } from './desktop-client-path'
import { DesktopDelivery } from './desktop-delivery'
import { DesktopPath, resumeSecret, type Carrier } from './desktop-path'

const dialCandidate = vi.hoisted(() => vi.fn())
vi.mock('./desktop-candidate-dial', () => ({ dialCandidate }))
vi.mock('./desktop-path-signaling', () => ({
  pathSignaling: () => ({ close: () => {}, request: async () => {} })
}))
let stop = () => {}
afterEach(() => {
  stop()
  vi.useRealTimers()
})

// Both routes share one bottleneck, and system buffers accept everything at once.
async function slowLink(mbps: number, first: DesktopRoute) {
  vi.useFakeTimers({
    toFake: ['performance', 'setTimeout', 'clearTimeout', 'setImmediate', 'clearImmediate']
  })
  const lifetime = new AbortController()
  const session = { id: 'session', secret: resumeSecret() }
  const state = { deaf: '' }
  const typed: number[] = []
  const switches: DesktopRoute[] = []
  const results = new Map<string, number>()
  function direction() {
    let busy = 0
    let held: (() => void)[] | undefined
    function send(text: string, deliver: () => void) {
      const now = performance.now()
      busy = Math.max(busy, now) + (text.length * 1.34 * 8) / (mbps * 1000)
      setTimeout(() => (held ? held.push(deliver) : deliver()), busy + 15 - now)
    }
    send.stall = (ms: number) => {
      held ??= []
      setTimeout(() => {
        const ready = held ?? []
        held = undefined
        for (const deliver of ready) {
          deliver()
        }
      }, ms)
    }
    return send
  }
  const up = direction()
  const down = direction()
  const host: DesktopPath = new DesktopPath(
    'host',
    session.id,
    session.secret,
    new DesktopDelivery(
      'host',
      (body) => {
        const { id, size, at } = JSON.parse(String(body))
        if (at) {
          typed.push(performance.now() - at)
        } else {
          host.delivery.send(JSON.stringify({ id, result: 'x'.repeat(size) }))
        }
      },
      () => {
        throw new Error('host delivery')
      }
    ),
    {
      online: () => true,
      live: () => true,
      active: () => {},
      lost: () => {},
      expire: () => {},
      suspect: () => {}
    }
  )
  let count = 0
  function open(route: DesktopRoute) {
    const transcript = `transcript-${++count}`
    const socket = {
      readyState: 1,
      bufferedAmount: 0,
      onmessage: (_event: { data: string }) => {},
      onclose: () => {},
      send: (raw: string) =>
        up(raw, () => socket.readyState === 1 && state.deaf !== route && host.receive(server, raw)),
      close: () => {
        if (socket.readyState === 1) {
          socket.readyState = 3
          socket.onclose()
          host.drop(server)
        }
      }
    }
    const server: Carrier = {
      route,
      transcript,
      busy: () => false,
      send: (data) => down(data, () => socket.readyState === 1 && socket.onmessage({ data })),
      close: () => socket.close()
    }
    const channel = { sealText: (v: string) => v, openText: (v: string) => v }
    return { socket, handshake: { channel, transcriptHashB64: () => transcript } }
  }
  dialCandidate.mockImplementation(async (route: DesktopRoute) => open(route))
  const control = {
    signal: lifetime.signal,
    online: true,
    paired: true,
    pairEpoch: 0,
    live: () => !lifetime.signal.aborted,
    close: () => {},
    approved: Promise.resolve(true),
    connected: () => {},
    congested: () => false
  }
  const initial = open(first)
  const args: unknown[] = [
    control,
    { selected: initial.socket, handshake: initial.handshake, signaling: {}, route: first },
    session,
    [],
    ['direct', 'peer'],
    { authenticated: () => {} },
    {
      onAnswer() {},
      onAuthenticated() {},
      onBinary() {},
      onText: (text: string) => results.set(JSON.parse(text).id, performance.now())
    },
    (route: DesktopRoute) => switches.push(route)
  ]
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the fixture supplies every member clientPath reads.
  const path = clientPath(...(args as Parameters<typeof clientPath>))
  stop = () => {
    lifetime.abort()
    host.close()
  }
  await vi.advanceTimersByTimeAsync(3000)
  expect(switches).toEqual([first])
  return { path, host, state, typed, switches, results, up, down }
}

it.each([1, 2, 5, 10].flatMap((mbps) => [1.5, 3.9].map((mb) => [mbps, mb])))(
  'delivers over %d Mbps a %d MB reply without changing routes',
  async (mbps, mb) => {
    const { path, typed, switches, results } = await slowLink(mbps, 'direct')
    const start = performance.now()
    path.delivery.send(JSON.stringify({ id: 'big', method: 'read', size: mb * 1e6 }))
    let keys = 0
    while (!results.has('big') && performance.now() - start < 120000) {
      keys++
      path.delivery.send(JSON.stringify({ at: performance.now() }))
      await vi.advanceTimersByTimeAsync(200)
    }
    // Two base64 layers and framing, plus a tenth for pauses.
    expect(results.get('big')! - start).toBeLessThan(((mb * 1.95 * 8) / mbps) * 1100 + 1000)
    expect(switches).toEqual(['direct'])
    expect(typed.length).toBeGreaterThanOrEqual(keys - 1)
    expect(Math.max(...typed)).toBeLessThan(500)
  }
)

it.each([1, 10])('replaces a route over %d Mbps that only delivers downwards', async (mbps) => {
  const { path, state, switches } = await slowLink(mbps, 'direct')
  path.delivery.send(JSON.stringify({ id: 'big', method: 'read', size: 7.5e6 }))
  await vi.advanceTimersByTimeAsync(1000)
  state.deaf = 'direct'
  const start = performance.now()
  const direct = path.active
  while (path.active === direct && performance.now() - start < 30000) {
    await vi.advanceTimersByTimeAsync(50)
  }
  expect(performance.now() - start).toBeLessThan(10000)
  await vi.advanceTimersByTimeAsync(5000)
  expect(switches).toEqual(['direct', 'peer'])
})

it('waits for a large reply to finish before upgrading', async () => {
  const { path, switches, results } = await slowLink(5, 'peer')
  await vi.advanceTimersByTimeAsync(64000)
  path.delivery.send(JSON.stringify({ id: 'big', method: 'read', size: 3e6 }))
  let changed = 0
  while (!results.has('big') || !changed) {
    await vi.advanceTimersByTimeAsync(20)
    changed ||= switches.length > 1 ? performance.now() : 0
  }
  expect(changed).toBeGreaterThanOrEqual(results.get('big')!)
  expect(switches).toEqual(['peer', 'direct'])
})

it('finishes large transfers both ways whatever stalls interrupt them', async () => {
  for (let seed = 1; seed <= 40; seed++) {
    const next = (n: number) => ((Math.sin(seed * 97 + n * 31) + 1) * 5000) % 1
    const { path, host, results, up, down } = await slowLink(100, 'direct')
    const start = performance.now()
    path.delivery.send(JSON.stringify({ id: 'big', method: 'read', size: 7e6 }))
    path.delivery.send(JSON.stringify({ id: 'up', method: 'write', size: 1, x: 'x'.repeat(3e6) }))
    let stalled = 0
    for (let n = 0; n < 3; n++) {
      await vi.advanceTimersByTimeAsync(next(4 * n) * 700)
      const ms = 1000 + next(4 * n + 1) * 1400
      const side = next(4 * n + 2)
      for (const lane of side < 0.4 ? [up, down] : side < 0.7 ? [up] : [down]) {
        lane.stall(ms)
      }
      await vi.advanceTimersByTimeAsync(ms)
      stalled += ms
    }
    while (results.size < 2 && performance.now() - start < 60000) {
      await vi.advanceTimersByTimeAsync(50)
    }
    expect([...results.keys()].sort(), `seed ${seed}`).toEqual(['big', 'up'])
    // Two seconds at full rate.
    expect(performance.now() - start - stalled, `seed ${seed}`).toBeLessThan(6000)
    await vi.advanceTimersByTimeAsync(100)
    expect(host.delivery.bytes + path.delivery.bytes, `seed ${seed}`).toBe(0)
    stop()
  }
}, 60000)
