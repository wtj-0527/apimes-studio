import { once } from 'node:events'
import { setImmediate as turn } from 'node:timers/promises'
import { selectDirect } from './desktop-direct'
import { WebSocket, WebSocketServer } from 'ws'
import { afterEach, expect, it, vi } from 'vitest'
import { PeerSocket } from '../../../shared/apimes/p2p/peer-socket'
import { DesktopControl } from './desktop-control'
import { getOrcaCloudAuthConfig } from '../../orca-profiles/cloud-auth/profile-cloud-auth-config'

const cleanup = new Set<() => void>()
afterEach(() => {
  for (const stop of cleanup) {
    stop()
  }
  cleanup.clear()
  vi.useRealTimers()
})

async function settle(until: () => boolean) {
  for (let i = 0; i < 1000 && !until(); i++) {
    await turn()
  }
  expect(until()).toBe(true)
}
async function listen(): Promise<[WebSocketServer, string]> {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0, autoPong: false })
  cleanup.add(() => {
    for (const ws of server.clients) {
      ws.terminate()
    }
    server.close()
  })
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') {
    throw new Error('address')
  }
  return [server, `http://127.0.0.1:${address.port}`]
}
let grants = 0
async function setup(route: 'peer' | 'direct' | 'relay' = 'peer', correlated = false) {
  vi.useFakeTimers({
    toFake: ['performance', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval']
  })
  const [server, origin] = await listen()
  const auth = getOrcaCloudAuthConfig(
    {
      APIMES_STUDIO_CLOUD_API_URL: origin,
      APIMES_STUDIO_CLOUD_CLIENT_ID: 'fixture',
      APIMES_STUDIO_RELAY_URL: origin
    },
    false,
    false
  )
  if (!auth.configured) {
    throw new Error('config')
  }
  const state: { late?: PromiseWithResolvers<never> } & Record<
    'stale' | 'enabled' | 'ack' | 'pong' | 'ready',
    boolean
  > &
    Record<'leases' | 'received', number> & {
      failure: string
      relay?: (asked: object) => object
    } = {
    stale: false,
    failure: '',
    enabled: true,
    ack: true,
    pong: true,
    leases: 0,
    received: 0,
    ready: true
  }
  const serve = (ws: WebSocket) => {
    let paired = false
    let serial = 0
    ws.on('message', (data) => {
      state.received++
      if (state.ack) {
        ws.send(
          JSON.stringify({
            type: 'leased',
            nonce: `next${++serial}`,
            requestId: state.stale ? 'first' : JSON.parse(String(data)).requestId
          })
        )
        if (!paired && state.ready) {
          ws.send(JSON.stringify({ type: 'ready' }))
          paired = true
        }
      }
    })
    ws.on('ping', (challenge) => {
      if (state.pong) {
        ws.pong(challenge)
      }
    })
    ws.send(JSON.stringify({ type: 'challenge', nonce: 'first', desktopResumeV2: correlated }))
  }
  server.on('connection', serve)
  const control = new DesktopControl(
    {
      config: auth.config,
      userId: 'fixture',
      current: () => state.enabled,
      publicKey: 'key',
      sign: () => new Uint8Array(64),
      call: async (_action, asked) => {
        state.leases++
        if (state.late) {
          return state.late.promise
        }
        if (state.failure === 'stalled') {
          return new Promise<never>(() => {})
        }
        if (state.failure) {
          throw new Error(state.failure)
        }
        return {
          serverNow: 0,
          planExpiresAt: 30000,
          expiresAt: 30000,
          ticket: 'fixture',
          ...state.relay?.(asked)
        }
      }
    },
    {
      grantId: `id${++grants}`,
      hostId: 'host',
      hostPublicKeyB64: 'host',
      deviceId: 'device',
      hostKey: 'key',
      deviceKey: 'key',
      name: 'fixture'
    }
  )
  cleanup.add(control.close)
  await control.open()
  control.route = route
  control.resumable = true
  const peer = new PeerSocket({
    encode: () => '',
    decode: () => null,
    write: () => {},
    dispose: () => {}
  })
  peer.receive('ready')
  control.bindPeer(peer)
  async function drop(code?: number) {
    const closed = once(control['ws']!, 'close')
    for (const ws of server.clients) {
      if (code) {
        ws.close(code)
      } else {
        ws.terminate()
      }
    }
    await closed
  }
  return { state, control, drop, peer, server, serve, origin }
}

const relayOf = (control: DesktopControl) =>
  new URL(control['ws']!.url).origin.replace('ws:', 'http:')

it('follows its tickets to another relay and back without touching the peer', async () => {
  const { control, state, peer, server, serve, origin } = await setup()
  const [other, url] = await listen()
  other.on('connection', serve)
  state.relay = () => ({ relayUrl: url })
  await vi.advanceTimersByTimeAsync(7000)
  await vi.advanceTimersByTimeAsync(250)
  await settle(() => control['authenticated'])
  expect(relayOf(control)).toBe(url)
  await settle(() => server.clients.size === 0)
  state.relay = () => ({})
  await vi.advanceTimersByTimeAsync(7000)
  await vi.advanceTimersByTimeAsync(250)
  await settle(() => control['authenticated'])
  expect(relayOf(control)).toBe(origin)
  expect(peer.readyState).toBe(1)
})

it('says that only the named relay fails, and takes the usual one', async () => {
  const { control, state, peer, origin } = await setup()
  const [gone, url] = await listen()
  gone.close()
  await once(gone, 'close')
  const reports: unknown[] = []
  state.relay = (asked) => {
    const reach = 'relayReach' in asked ? asked.relayReach : undefined
    reports.push(reach)
    return reach === 'blocked' ? { relayAway: url } : { relayUrl: url }
  }
  await vi.advanceTimersByTimeAsync(7000)
  for (let i = 0; i < 20; i++) {
    await vi.advanceTimersByTimeAsync(100)
    for (let j = 0; j < 20; j++) {
      await turn()
    }
  }
  await settle(() => control['authenticated'])
  expect(relayOf(control)).toBe(origin)
  expect(reports).toEqual([undefined, undefined, undefined, 'blocked'])
  expect(peer.readyState).toBe(1)
})

it('keeps the authenticated direct socket usable during relay replacement', async () => {
  const { control, drop } = await setup('direct')
  const direct = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  cleanup.add(() => {
    for (const socket of direct.clients) {
      socket.terminate()
    }
    direct.close()
  })
  await once(direct, 'listening')
  const addr = direct.address()
  if (!addr || typeof addr === 'string') {
    throw new Error('address')
  }
  direct.on('connection', (ws) => ws.on('message', (bytes) => ws.send(bytes)))
  const selected = await selectDirect(
    ['local'],
    control.signal,
    async () => true,
    async (_, signal) => {
      const socket = new WebSocket(`ws://127.0.0.1:${addr.port}`)
      signal.addEventListener('abort', () => socket.terminate(), { once: true })
      await once(socket, 'open')
      return socket
    }
  )
  const socket = selected!.socket
  await drop()
  const echo = once(socket, 'message')
  socket.send('read')
  expect(String((await echo)[0])).toBe('read')
  await vi.advanceTimersByTimeAsync(250)
  await settle(() => control['authenticated'])
  expect(socket.readyState).toBe(WebSocket.OPEN)
  await drop(4004)
  expect(socket.readyState).not.toBe(WebSocket.OPEN)
})

it('keeps the peer live across a relay replacement', async () => {
  const { control, drop, peer } = await setup('peer')
  await vi.advanceTimersByTimeAsync(3000)
  await drop()
  expect(control.live()).toBe(true)
  await vi.advanceTimersByTimeAsync(250)
  await settle(() => control['authenticated'])
  expect(control['deadline']).toBe(33250)
  expect(peer.readyState).toBe(1)
  await drop(4005)
  expect(control.failure).toBe('desktop_account_limit')
  expect(peer.readyState).toBe(3)
})

it('recovers a failed renewal only after relay acknowledgement', async () => {
  const { control, state } = await setup()
  state.failure = 'fetch failed'
  await vi.advanceTimersByTimeAsync(7000)
  expect(control.live()).toBe(true)
  state.failure = ''
  await vi.advanceTimersByTimeAsync(250)
  await settle(() => control['deadline'] === 37250)
  expect(control.live()).toBe(true)
})

it.each(['fetch failed', 'unconfirmed', 'unanswered', 'unpaired'])(
  'never extends the lease for %s',
  async (reason) => {
    const { control, state, peer, drop } = await setup('peer', reason === 'unanswered')
    if (reason === 'fetch failed') {
      state.failure = reason
    }
    if (reason === 'unconfirmed' || reason === 'unanswered') {
      state.ack = false
    }
    if (reason === 'unpaired') {
      state.ready = false
      await drop()
    }
    for (let i = 0; i < 30; i++) {
      await vi.advanceTimersByTimeAsync(1000)
      for (let j = 0; j < 10; j++) {
        await turn()
      }
    }
    expect(state.leases).toBeGreaterThan(1)
    expect(control.signal.aborted).toBe(true)
    expect(peer.readyState).toBe(3)
  }
)

it.each(['revoked', 'studio_plan_required', 'expired', 'desktop_account_limit', 'disabled'])(
  'honors %s within the active lease',
  async (reason) => {
    const { control, state } = await setup()
    if (reason === 'disabled') {
      state.enabled = false
    } else {
      state.failure = reason
    }
    await vi.advanceTimersByTimeAsync(10000)
    expect(control.signal.aborted).toBe(true)
  }
)

it('ignores unsolicited pong and detects a silent relay', async () => {
  const { control, state, server } = await setup('relay')
  state.pong = false
  await vi.advanceTimersByTimeAsync(12000)
  expect(control.live()).toBe(true)
  const pong = once(control['ws']!, 'pong')
  for (const socket of server.clients) {
    socket.pong()
  }
  await pong
  await vi.advanceTimersByTimeAsync(4000)
  expect(control.signal.aborted).toBe(true)
})

it('retains the peer across ten simulated minutes of intermittent control loss', async () => {
  const { control, drop, peer } = await setup()
  for (let cycle = 0; cycle < 40; cycle++) {
    await vi.advanceTimersByTimeAsync(5000)
    await drop()
    await vi.advanceTimersByTimeAsync(250)
    await settle(() => control['authenticated'])
    await vi.advanceTimersByTimeAsync(9750)
    expect(peer.readyState).toBe(1)
  }
  expect(control.signal.aborted).toBe(false)
  expect(control.live()).toBe(true)
})

it('bounds a hung renewal even when its promise ignores cancellation', async () => {
  const { control, state, peer } = await setup()
  state.failure = 'stalled'
  await vi.advanceTimersByTimeAsync(11000)
  expect(state.leases).toBe(2)
  state.failure = ''
  await vi.advanceTimersByTimeAsync(250)
  await settle(() => control['deadline'] === 41250)
  expect(peer.readyState).toBe(1)
})
it.each(['relay', 'direct', 'peer'] as const)(
  'a network wake leaves a healthy %s connection open',
  async (route) => {
    const { control, state } = await setup(route)
    const socket = control['ws']
    control.retryNow()
    await vi.advanceTimersByTimeAsync(1000)
    expect(control.live()).toBe(true)
    expect(control['ws']).toBe(socket)
    expect(state.leases).toBe(1)
  }
)

it('replaces a one-way control socket despite inbound credits, keeping data until revocation', async () => {
  const { state, server, control, peer } = await setup('direct')
  state.pong = false
  state.ack = false
  const [old] = server.clients
  for (let i = 0; i < 3; i++) {
    await vi.advanceTimersByTimeAsync(4000)
    const received = once(control['ws']!, 'message')
    old!.send(JSON.stringify({ type: 'credit' }))
    await received
  }
  await vi.advanceTimersByTimeAsync(4000)
  await settle(() => old!.readyState === WebSocket.CLOSED)
  expect(peer.readyState).toBe(1)
  state.ack = true
  await vi.advanceTimersByTimeAsync(250)
  await settle(() => control['authenticated'])
  for (const ws of server.clients) {
    ws.close(4004)
  }
  await settle(() => control.signal.aborted)
  expect(peer.readyState).toBe(3)
})
it('replaces an unanswered renewal without counting on the newer ticket', async () => {
  const { control, state } = await setup('relay', true)
  state.ack = false
  await vi.advanceTimersByTimeAsync(7000)
  await settle(() => state.received === 2)
  state.ack = true
  await vi.advanceTimersByTimeAsync(5000)
  await settle(() => control['deadline'] !== 30000)
  expect(state.leases).toBe(3)
  expect(control['deadline']).toBe(37000)
  await vi.advanceTimersByTimeAsync(2000)
  await settle(() => control['deadline'] === 44000)
  expect(control.live()).toBe(true)
})
it.each([
  ['revoked', true],
  ['device_limit', true],
  ['fetch failed', false],
  ['authorization_unavailable', false]
])('handles %s arriving after another ticket was acknowledged', async (reason, ends) => {
  const { control, state, server } = await setup('relay', true)
  state.ack = false
  await vi.advanceTimersByTimeAsync(7000)
  await settle(() => state.received === 2)
  state.late = Promise.withResolvers<never>()
  await vi.advanceTimersByTimeAsync(5000)
  expect(state.leases).toBe(3)
  const [socket] = server.clients
  socket!.send(JSON.stringify({ type: 'leased', nonce: 'later', requestId: control['nonce'] }))
  await settle(() => control['nonce'] === 'later')
  state.late.reject(new Error(reason))
  await turn()
  expect(control.signal.aborted).toBe(ends)
  if (!ends) {
    expect(control['pendingRetry']).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1500)
    expect(state.leases).toBe(3)
  }
})
it('rejects an old lease reply on a correlated relay', async () => {
  const { control, state } = await setup('peer', true)
  state.stale = true
  const message = once(control['ws']!, 'message')
  await vi.advanceTimersByTimeAsync(10000)
  await message
  expect(control['deadline']).toBe(30000)
})

it('replaces a relay connection that a network change left dead without waiting for its heartbeat', async () => {
  const { control, state, peer } = await setup('direct')
  const old = control['ws']!
  state.pong = false
  control.probeNetwork()
  await vi.advanceTimersByTimeAsync(1999)
  expect(control['ws']).toBe(old)
  await vi.advanceTimersByTimeAsync(1)
  expect(control['ws']).toBeUndefined()
  state.pong = true
  await vi.advanceTimersByTimeAsync(250)
  await settle(() => control['authenticated'])
  expect(peer.readyState).toBe(1)
})
it('keeps a relay connection that answers after a network change', async () => {
  const { control, state } = await setup('relay')
  const old = control['ws']!
  const pong = once(old, 'pong')
  control.probeNetwork()
  await pong
  await vi.advanceTimersByTimeAsync(3000)
  expect(control['ws']).toBe(old)
  expect(state.leases).toBe(1)
})
it.each([
  ['keeps a busy relay connection that has not answered yet', 1000, true],
  ['replaces a relay connection that only had buffered data', 0, false]
])('%s after a network change', async (_, wait, kept) => {
  const { control, state, server } = await setup('direct')
  const old = control['ws']!
  state.pong = false
  control.probeNetwork()
  await vi.advanceTimersByTimeAsync(wait)
  const credit = once(old, 'message')
  for (const ws of server.clients) {
    ws.send(JSON.stringify({ type: 'credit' }))
  }
  await credit
  await vi.advanceTimersByTimeAsync(2000 - wait)
  expect(control['ws'] === old).toBe(kept)
})
