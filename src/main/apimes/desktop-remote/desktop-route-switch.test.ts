import { once } from 'node:events'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { WebSocket, WebSocketServer } from 'ws'
import { PeerSocket } from '../../../shared/apimes/p2p/peer-socket'
import type { DesktopRoute } from '../../../shared/apimes/desktop-remote'
import { authenticate } from './desktop-client'
import type * as Direct from './desktop-direct'
import type * as Path from '#shared/apimes/link-path/desktop-path'
import { resumeSecret } from '#shared/apimes/link-path/desktop-path-proof'
import { deniedDesktopRequest } from './desktop-permissions'
import { fixture } from './desktop-relay-session.test-support'
import { openLegacy } from './desktop-replacement.test-support'

const net = vi.hoisted(() => ({
  lan: false,
  peer: true,
  addresses: [''],
  oldDevice: false,
  oldHost: false,
  peers: new Map<string, { receive: (frame: string) => void }>(),
  sockets: new Array<{ readyState: number }>()
}))
vi.mock('./desktop-addresses', () => ({ addresses: () => net.addresses }))
vi.mock('./desktop-direct', async (load) => {
  const real = await load<typeof Direct>()
  return {
    selectDirect: (
      addresses: string[],
      signal: AbortSignal,
      verify: (s: WebSocket) => Promise<unknown>
    ) =>
      real.selectDirect(addresses, signal, verify, async (address) => {
        if (!net.lan) {
          throw new Error('timeout')
        }
        const socket = new WebSocket(address)
        await once(socket, 'open')
        return socket
      })
  }
})
// Builds from before this negotiation neither send the key without a session id nor answer to it.
vi.mock('#shared/apimes/link-path/desktop-path', async (load) => {
  const real = await load<typeof Path>()
  return {
    ...real,
    resumeSecret: () => (net.oldDevice ? '' : real.resumeSecret()),
    validSecret: (value: unknown) => !net.oldHost && real.validSecret(value)
  }
})
vi.mock('../../host/electron-peer-session', () => ({
  answerPeer: async (
    offer: string,
    attach: (socket: PeerSocket) => void,
    _attempt?: unknown,
    exchange?: (offer: string) => Promise<string>
  ) => {
    let other: { receive: (frame: string) => void } | undefined
    const socket: PeerSocket = new PeerSocket({
      encode: (bytes) => Buffer.from(bytes).toString('base64'),
      decode: (data) => Buffer.from(data, 'base64'),
      write: (frame) =>
        setImmediate(() => {
          other?.receive(frame)
          socket.receive(`ack:${frame.length}`)
        }),
      dispose: () => setImmediate(() => other?.receive('closed'))
    })
    net.sockets.push(socket)
    attach(socket)
    if (!net.peer) {
      throw new Error('unreachable')
    }
    if (!exchange) {
      other = net.peers.get(offer)
      net.peers.set(`${offer}:answer`, socket)
      socket.receive('ready')
      return offer
    }
    const id = String(net.peers.size)
    net.peers.set(id, socket)
    await exchange(id)
    other = net.peers.get(`${id}:answer`)
    socket.receive('ready')
    return id
  }
}))
vi.mock('node:timers/promises', () => ({
  setTimeout: () => new Promise((resolve) => setImmediate(resolve))
}))

const cleanup = new Set<() => void | Promise<void>>()
beforeEach(() => {
  Object.assign(net, { lan: false, peer: true, oldDevice: false, oldHost: false })
  net.peers.clear()
  net.sockets.length = 0
})
afterEach(async () => {
  for (const stop of Array.from(cleanup).toReversed()) {
    await stop()
  }
  cleanup.clear()
})

async function link(relayResumes = false, prepare?: (f: Fixture) => void, capability?: string) {
  const f = await fixture(cleanup, relayResumes, capability)
  prepare?.(f)
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  cleanup.add(() => {
    server.clients.forEach((ws) => ws.terminate())
    server.close()
  })
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') {
    throw new Error('address')
  }
  net.addresses = [`ws://127.0.0.1:${address.port}`]
  f.wiring.attachTransport({
    onMessage: (handler) =>
      server.on('connection', (ws) => {
        net.sockets.push(ws)
        ws.on('message', (raw) => handler(String(raw), () => {}, ws))
      }),
    onConnectionClose: (handler) =>
      server.on('connection', (ws) => ws.on('close', () => handler(null, ws, false))),
    setClientId() {},
    terminateClientConnections: () => 0
  })
  const call = f.shared(false, ['direct', 'peer', 'relay'])
  // The fixture drops its relay on the second list.
  expect(await call('repo.first')).toMatchObject({ ok: true })
  f.states.length = 0
  const ends = () => [f.devices[0]!, f.hosts[0]!]
  const routes = () => ends().map((control) => control.route)
  const on = (route: DesktopRoute) =>
    vi.waitFor(() => expect(routes()).toEqual([route, route]), 5000)
  async function joinLan() {
    net.lan = true
    f.devices[0]!.retryNow()
    await on('direct')
  }
  return { ...f, call, ends, routes, on, joinLan }
}
type Fixture = Awaited<ReturnType<typeof fixture>>
const open = () => net.sockets.filter((socket) => socket.readyState === 1)

it('moves from peer to LAN under load and delivers every request once and in order', async () => {
  // All replies together stay under the 8 MB queue.
  const large = 'x'.repeat(40_000)
  const { call, requests, states, ends, routes, joinLan } = await link(false, (f) => {
    f.service.answer = (method) => method + large
  })
  expect(routes()).toEqual(['peer', 'peer'])
  expect(ends().map((control) => control.leased)).toEqual([true, true])
  const sent = Array.from({ length: 60 }, (_, i) => `repo.write${i}`)
  const answers = sent.map((method) => call(method))
  await joinLan()
  const later = sent.map((method) => `${method}.lan`)
  answers.push(...later.map((method) => call(method)))
  const results = await Promise.all(answers)
  expect(results.map((r) => r.ok && r.result)).toEqual([...sent, ...later].map((m) => m + large))
  expect(requests).toEqual(['repo.first', ...sent, ...later])
  expect(states.filter((state) => state !== 'ready')).toEqual([])
})

it.each([
  { oldDevice: true, oldHost: false },
  { oldDevice: false, oldHost: true },
  { oldDevice: true, oldHost: true }
])('keeps one route with an end that cannot switch: %o', async (old) => {
  Object.assign(net, old)
  const { call, ends, devices } = await link()
  expect(ends().map((control) => [control.leased, control.continuity])).toEqual([
    [false, false],
    [false, false]
  ])
  net.lan = true
  devices[0]!.retryNow()
  expect(await call('repo.write')).toMatchObject({ ok: true })
  expect(ends().map((control) => control.route)).toEqual(['peer', 'peer'])
})

// [device renews, host renews, independent authorization, leased switching]
it.each([
  [true, true, true, false],
  [false, true, false, true],
  [false, false, false, true],
  [true, false, false, false]
])(
  'agrees on one authorization once the relay can resume: %s %s',
  async (deviceRenews, hostRenews, independent, leased) => {
    const { call, ends, joinLan } = await link(true, (f) =>
      Object.assign(f.service, { deviceRenews, hostRenews })
    )
    expect(ends().map((control) => control.independent)).toEqual([independent, independent])
    expect(ends().map((control) => control.leased)).toEqual([leased, leased])
    if (independent || leased) {
      await joinLan()
    }
    expect(await call('repo.write')).toMatchObject({ ok: true })
  }
)

it('ignores the capability name that nightly builds acted on, and still reaches the LAN', async () => {
  const { call, ends, joinLan } = await link(true, undefined, 'correlated')
  expect(ends().map((control) => control.correlated)).toEqual([false, false])
  expect(ends().map((control) => control.independent)).toEqual([false, false])
  await joinLan()
  expect(await call('repo.write')).toMatchObject({ ok: true })
})

it('keeps a nightly controller on one route when the relay can resume', async () => {
  net.oldDevice = true
  const { call, ends, devices, states } = await link(true, (f) => {
    f.service.nightlyDevice = true
    f.service.answer = () => 'x'.repeat(40_000)
  })
  expect(ends().map((control) => control.continuity)).toEqual([false, false])
  net.lan = true
  devices[0]!.retryNow()
  expect(await call('repo.write')).toMatchObject({ ok: true })
  expect(ends().map((control) => control.route)).toEqual(['peer', 'peer'])
  expect(states.filter((state) => state !== 'ready')).toEqual([])
})

it('closes every route at once when access is revoked right after a switch', async () => {
  const { ends, revoke, joinLan } = await link()
  await joinLan()
  revoke()
  await vi.waitFor(() => expect(ends().every((control) => control.signal.aborted)).toBe(true))
  expect(ends().map((control) => control.online)).toEqual([false, false])
  await vi.waitFor(() => expect(open()).toEqual([]))
})

it.each([0, 1])('closes every route when end %i stops', async (index) => {
  const { ends, joinLan } = await link()
  await joinLan()
  ends()[index]!.close()
  await vi.waitFor(() => expect(ends().every((control) => control.signal.aborted)).toBe(true))
  await vi.waitFor(() => expect(open()).toEqual([]))
})

it('ends a switched link with its ticket', async () => {
  const { ends, joinLan } = await link(false, (f) => (f.service.ticketMs = 1500))
  await joinLan()
  expect(ends().every((control) => control.live())).toBe(true)
  // Either ticket timer can close the LAN socket before the other endpoint aborts.
  await vi.waitFor(() => {
    expect(open()).toEqual([])
    expect(ends().every((control) => control.signal.aborted)).toBe(true)
  }, 3000)
})

it('leaves a route the user turns off at once', async () => {
  const { call, devices, joinLan, on, states } = await link()
  await joinLan()
  const lan = open()
  devices[0]!.migrate!(['peer', 'relay'], false)
  await vi.waitFor(() => expect(lan.every((socket) => socket.readyState !== 1)).toBe(true))
  await on('peer')
  expect(await call('repo.write')).toMatchObject({ ok: true })
  expect(states.filter((state) => state !== 'ready')).toEqual([])
})

it('keeps a LAN link through a relay drop, and ends one that loses both', async () => {
  const { call, ends, drop, joinLan, states } = await link()
  await joinLan()
  drop()
  await vi.waitFor(() => expect(ends().map((control) => control.paired)).toEqual([false, false]))
  expect(await call('repo.write')).toMatchObject({ ok: true })
  await vi.waitFor(() => expect(ends().map((c) => c.paired)).toEqual([true, true]), 5000)
  expect(states.filter((state) => state !== 'ready')).toEqual([])
  drop()
  await vi.waitFor(() => expect(ends().map((control) => control.paired)).toEqual([false, false]))
  for (const socket of net.sockets) {
    if (socket instanceof WebSocket) {
      socket.terminate()
    }
  }
  await vi.waitFor(() => expect(ends().every((control) => control.signal.aborted)).toBe(true))
})

it('keeps large files off the relay after the link falls back to it', async () => {
  const denied: boolean[] = []
  const { call, joinLan, on } = await link(false, (f) => {
    f.service.answer = (method, ws) =>
      denied.push(!!deniedDesktopRequest('desktop:grant', { method }, ws))
  })
  await joinLan()
  await call('files.readChunk')
  net.lan = false
  net.peer = false
  for (const socket of net.sockets) {
    if (socket instanceof WebSocket) {
      socket.terminate()
    }
  }
  await on('relay')
  await call('files.readChunk')
  expect(denied).toEqual([false, false, true])
})

it('starts over for a device that lost its session, whichever build it runs', async () => {
  const f = await fixture(cleanup)
  const host = f.startHost()
  const device = f.make()
  const { signaling, data } = await device.open()
  const offer = { method: 'addresses', probe: 1, resume: 1 }
  const first = await openLegacy(device, signaling, true)
  expect(await first({ ...offer, resumeKey: resumeSecret() })).toMatchObject({ continuity: 1 })
  const again = await openLegacy(device, signaling, true)
  expect(await again({ ...offer, resumeKey: resumeSecret() })).toMatchObject({ continuity: 1 })
  expect(host.leased).toBe(true)
  const older = await openLegacy(device, signaling, true)
  expect(await older(offer)).not.toHaveProperty('continuity')
  expect([host.leased, host.continuity]).toEqual([false, false])
  expect(await older({ method: 'relay' })).toBe(true)
  const h = await authenticate(device, data, [])
  const answer = new Promise((resolve) => {
    data.onmessage = (e) => resolve(JSON.parse(h.channel.openText(String(e.data))!))
  })
  data.send(h.channel.sealText(JSON.stringify({ id: 'a', method: 'repo.write' })))
  expect(await answer).toMatchObject({ id: 'a', ok: true })
})
