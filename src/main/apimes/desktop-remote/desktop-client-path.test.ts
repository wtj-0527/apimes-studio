import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { DesktopRoute } from '../../../shared/apimes/desktop-remote'
import { DesktopLinkLog } from './desktop-link-log'
import { clientPath } from './desktop-client-path'
import { DesktopDelivery } from '#shared/apimes/link-path/desktop-delivery'
import { DesktopPath, resumeSecret, type Carrier } from '#shared/apimes/link-path/desktop-path'

const mocks = vi.hoisted(() => ({
  selectDirect: vi.fn(),
  dialPeer: vi.fn(),
  authenticate: vi.fn(),
  request: vi.fn()
}))
vi.mock('./desktop-direct', () => ({ selectDirect: mocks.selectDirect }))
vi.mock('./desktop-peer', () => ({ dialPeer: mocks.dialPeer }))
vi.mock('./desktop-authenticate', () => ({ authenticate: mocks.authenticate }))
vi.mock('#shared/apimes/link-path/desktop-link-features', () => ({
  desktopFeature: () => true
}))
vi.mock('./desktop-routes', () => ({ discoverRoutes: () => ({ addresses: [] }) }))
vi.mock('./desktop-path-signaling', () => ({
  pathSignaling: () => ({ close: () => {}, request: mocks.request })
}))
vi.mock('./desktop-candidate', async (load) => ({
  ...(await load<object>()),
  verifyCandidate: async () => {}
}))

type Socket = {
  route: DesktopRoute
  readyState: number
  bufferedAmount: number
  silent: boolean
  onmessage?: (event: { data: string }) => void
  onclose?: () => void
  send: (raw: string) => void
  close: () => void
}
let stop: (() => void) | undefined
beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  stop?.()
  vi.useRealTimers()
  vi.resetAllMocks()
})

async function link(plan: DesktopRoute[], first: DesktopRoute) {
  const lifetime = new AbortController()
  const session = { id: 'session', secret: resumeSecret() }
  const up = new Set<DesktopRoute>([first])
  const silent = new Set<DesktopRoute>()
  const dials: { route: DesktopRoute; at: number }[] = []
  const received: string[] = []
  const lanes: Socket[] = []
  let transcripts = 0
  const host = new DesktopPath(
    'host',
    session.id,
    session.secret,
    new DesktopDelivery(
      'host',
      (body) => received.push(String(body)),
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
  function open(route: DesktopRoute) {
    const transcript = `transcript-${++transcripts}`
    const socket: Socket = {
      route,
      readyState: 1,
      bufferedAmount: 0,
      silent: silent.has(route),
      send: (raw) =>
        queueMicrotask(() => {
          if (!socket.silent && socket.readyState === 1) {
            host.receive(server, raw)
          }
        }),
      close: () => {
        if (socket.readyState === 1) {
          socket.readyState = 3
          socket.onclose?.()
          host.drop(server)
        }
      }
    }
    const server: Carrier = {
      route,
      transcript,
      busy: () => false,
      send: (data) =>
        queueMicrotask(() => {
          if (!socket.silent && socket.readyState === 1) {
            socket.onmessage?.({ data })
          }
        }),
      close: () => socket.close()
    }
    const handshake = {
      channel: { sealText: (v: string) => v, openText: (v: string) => v },
      transcriptHashB64: () => transcript
    }
    lanes.push(socket)
    return { socket, handshake }
  }
  const handshakes = new Map<unknown, unknown>()
  function dial(route: DesktopRoute) {
    dials.push({ route, at: Date.now() })
    if (!up.has(route)) {
      return null
    }
    const { socket, handshake } = open(route)
    handshakes.set(socket, handshake)
    return { socket, handshake }
  }
  mocks.selectDirect.mockImplementation(async () => {
    const value = dial('direct')
    return value && { socket: value.socket, handshake: value.handshake }
  })
  mocks.dialPeer.mockImplementation(async () => dial('peer'))
  mocks.request.mockImplementation(async (method: string) => {
    if (method !== 'relay') {
      return {}
    }
    const value = dial('relay')
    control.lane = value?.socket
    return !!value
  })
  mocks.authenticate.mockImplementation(async (_: unknown, socket: unknown) =>
    handshakes.get(socket)
  )
  const control = {
    lane: lanes.at(1),
    onNetwork: () => {},
    migrate: (_routes: DesktopRoute[], _force: boolean) => {},
    signal: lifetime.signal,
    online: true,
    paired: true,
    pairEpoch: 0,
    live: () => !lifetime.signal.aborted,
    close: vi.fn(),
    stopWith: vi.fn(),
    log: new DesktopLinkLog('device'),
    approved: Promise.resolve(true),
    connected: () => {},
    congested: () => false,
    full: () => false,
    refreshRelay: vi.fn(),
    dataLane: () => control.lane
  }
  const initial = open(first)
  const args: unknown[] = [
    control,
    {
      selected: initial.socket,
      handshake: initial.handshake,
      signaling: {},
      signalHandshake: {},
      route: first
    },
    session,
    [],
    plan,
    { authenticated: () => {} },
    { onAnswer() {}, onAuthenticated() {}, onText() {}, onBinary() {} },
    () => {}
  ]
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the fixture supplies every member clientPath reads.
  const path = clientPath(...(args as Parameters<typeof clientPath>))
  stop = () => {
    lifetime.abort()
    host.close()
  }
  await vi.advanceTimersByTimeAsync(300)
  expect(path.active?.route).toBe(first)
  const current = () => lanes.findLast((lane) => lane.readyState === 1)!
  let sent = 0
  return {
    path,
    control,
    up,
    silent,
    dials,
    lanes,
    lifetime,
    initial: initial.socket,
    current,
    async verify() {
      const body = JSON.stringify({ id: `call-${++sent}`, method: 'write' })
      expect(Reflect.get(path, 'delivery').send(body)).toBe(true)
      await vi.advanceTimersByTimeAsync(300)
      expect(received.filter((value) => value === body)).toHaveLength(1)
    }
  }
}

it('keeps retrying after every route fails and resumes delivery', async () => {
  const net = await link(['direct', 'relay'], 'direct')
  await net.verify()
  net.up.clear()
  net.initial.close()
  await vi.advanceTimersByTimeAsync(5500)
  const rounds = net.dials.filter((d) => d.route === 'relay')
  expect(rounds.length).toBeGreaterThanOrEqual(4)
  const gaps = rounds.slice(1).map((d, i) => d.at - rounds[i].at)
  expect(gaps.every((gap) => gap >= 250 && gap <= 4900)).toBe(true)
  expect(gaps.at(-1)).toBeGreaterThan(gaps[0])
  await vi.advanceTimersByTimeAsync(5000)
  expect(net.path.active).toBeUndefined()
  net.up.add('direct')
  await vi.advanceTimersByTimeAsync(5000)
  expect(net.path.active?.route).toBe('direct')
  await net.verify()
})

it('returns from relay to direct without interrupting the relay first', async () => {
  const net = await link(['direct', 'relay'], 'relay')
  let closedEarly = false
  net.initial.onclose = ((close) => () => {
    closedEarly ||= net.path.active?.route !== 'direct'
    close?.()
  })(net.initial.onclose)
  await vi.advanceTimersByTimeAsync(55000)
  expect(net.path.active?.route).toBe('relay')
  expect(net.dials).toHaveLength(0)
  net.up.add('direct')
  await vi.advanceTimersByTimeAsync(12000)
  expect(net.path.active?.route).toBe('direct')
  expect(closedEarly).toBe(false)
  await net.verify()
})

it('backs off upgrades that keep failing while the relay stays up', async () => {
  const net = await link(['direct', 'relay'], 'relay')
  await vi.advanceTimersByTimeAsync(600000)
  expect(net.path.active?.route).toBe('relay')
  expect(net.initial.readyState).toBe(1)
  expect(net.dials.length).toBeGreaterThanOrEqual(2)
  expect(net.dials.length).toBeLessThanOrEqual(7)
})

it('retries when a candidate never answers its bind', async () => {
  const net = await link(['direct', 'relay'], 'direct')
  net.silent.add('direct')
  net.initial.close()
  await vi.advanceTimersByTimeAsync(1000)
  expect(net.path.busy).toBe(true)
  net.silent.clear()
  await vi.advanceTimersByTimeAsync(12000)
  expect(net.path.active).toBeDefined()
  await net.verify()
})

it('recovers when the active route drops while another candidate is pending', async () => {
  const net = await link(['direct', 'relay'], 'relay')
  net.up.add('direct')
  net.silent.add('direct')
  await vi.advanceTimersByTimeAsync(66000)
  expect(net.path.busy).toBe(true)
  net.initial.close()
  net.silent.clear()
  await vi.advanceTimersByTimeAsync(15000)
  expect(net.path.active).toBeDefined()
  await net.verify()
})

it('does not dial again on the preferred route', async () => {
  const net = await link(['direct', 'relay'], 'direct')
  net.up.add('relay')
  await vi.advanceTimersByTimeAsync(600000)
  expect(net.dials).toHaveLength(0)
  expect(net.initial.readyState).toBe(1)
})

it('tries the preferred route at once after a network change', async () => {
  const net = await link(['direct', 'relay'], 'relay')
  net.up.add('direct')
  net.control.onNetwork()
  await vi.advanceTimersByTimeAsync(500)
  expect(net.path.active?.route).toBe('direct')
})

it('keeps trying a LAN that starts working minutes after it is joined', async () => {
  const net = await link(['direct', 'relay'], 'relay')
  await vi.advanceTimersByTimeAsync(400000)
  const joined = Date.now()
  net.dials.length = 0
  net.control.onNetwork()
  await vi.advanceTimersByTimeAsync(306000)
  const tries = net.dials.map(({ at }) => (at - joined) / 60000)
  for (const minute of [0, 1, 2, 5]) {
    expect(tries.some((at) => at >= minute && at < minute + 0.1)).toBe(true)
  }
  expect(tries.length).toBeLessThanOrEqual(6)
  net.up.add('direct')
  await vi.advanceTimersByTimeAsync(130000)
  expect(net.path.active?.route).toBe('direct')
  await net.verify()
})

it('returns less and less often to a LAN that keeps dropping, until it holds', async () => {
  const net = await link(['direct', 'relay'], 'relay')
  net.up.add('relay').add('direct')
  const visits: number[] = []
  async function visit(limit: number) {
    const start = Date.now()
    while (net.path.active?.route !== 'direct' && Date.now() - start < limit) {
      await vi.advanceTimersByTimeAsync(1000)
    }
    expect(net.path.active?.route).toBe('direct')
    return (Date.now() - start) / 60000
  }
  async function drop(after: number) {
    await vi.advanceTimersByTimeAsync(after)
    net.current().close()
    await vi.advanceTimersByTimeAsync(500)
  }
  await visit(70000)
  for (let i = 0; i < 7; i++) {
    await drop(20000)
    visits.push(await visit(1200000))
  }
  // Tries keep their usual pace, so one can come about two minutes after the wait ends.
  const waits = [0, 2, 4, 8, 16, 16, 16]
  for (const [i, wait] of waits.entries()) {
    expect(visits[i]).toBeGreaterThanOrEqual(wait - 0.1)
    expect(visits[i]).toBeLessThan(wait + 2.3)
  }
  await drop(20000)
  expect(net.path.active?.route).toBe('relay')
  net.control.onNetwork()
  await visit(1000)
  await drop(20000)
  await drop(20000)
  await visit(300000)
  await drop(310000)
  expect(net.path.active?.route).toBe('direct')
  await net.verify()
})

it('stops dialing once aborted', async () => {
  const net = await link(['direct', 'relay'], 'direct')
  net.up.clear()
  net.initial.close()
  await vi.advanceTimersByTimeAsync(1000)
  const count = net.dials.length
  expect(count).toBeGreaterThan(0)
  net.lifetime.abort()
  await vi.advanceTimersByTimeAsync(600000)
  expect(net.dials).toHaveLength(count)
})

it('looks for another route at once when the preferred one stops answering', async () => {
  const net = await link(['direct', 'relay'], 'direct')
  net.up.add('relay')
  net.initial.silent = true
  await vi.advanceTimersByTimeAsync(20000)
  expect(net.path.active?.route).toBe('relay')
  await net.verify()
})

it('runs a forced migration that arrives while a dial is in progress', async () => {
  const net = await link(['direct', 'relay', 'peer'], 'relay')
  let release = () => {}
  mocks.selectDirect.mockImplementationOnce(
    () => new Promise((resolve) => (release = () => resolve(null)))
  )
  net.control.onNetwork()
  await vi.advanceTimersByTimeAsync(10)
  net.up.add('peer')
  net.control.migrate(['peer', 'relay'], true)
  await vi.advanceTimersByTimeAsync(1000)
  expect(net.path.active?.route).toBe('relay')
  release()
  await vi.advanceTimersByTimeAsync(1000)
  expect(net.path.active?.route).toBe('peer')
})
