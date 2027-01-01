import { probeClient, serveProbe } from './speed-probe'
// @orca-isolated-worker
import { afterEach, expect, it, vi } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { WebSocketServer, type WebSocket } from 'ws'
import * as desktopHost from './desktop-host'
import { randomUUID } from 'node:crypto'
import { DesktopControl } from './desktop-control'
import { DesktopService } from './desktop-pairing'
import { DesktopApi, digest } from './desktop-api'
import { installDesktopRemote } from './desktop-service'
import { desktopLinks } from './desktop-links'
import { app, powerMonitor } from 'electron'
import type { OrcaRuntimeRpcServer } from '../../runtime/rpc/server/runtime-rpc'
import { addEnvironmentFromPairingCode } from '../../../shared/remote-runtime/host-store/runtime-environment-store-operations'
import { deniedDesktopRequest } from './desktop-permissions'
import { relaySockets } from './desktop-video'

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  return {
    app: new EventEmitter(),
    powerMonitor: new EventEmitter(),
    ipcMain: { handle() {}, removeHandler() {} }
  }
})
vi.mock('../../orca-profiles/cloud-auth/active-team-capabilities', () => ({
  getActiveOrcaSessionAccount: () => '1',
  isActiveCloudFlagOn: () => true,
  getActiveCloudCapabilities: () => ({}),
  onTeamCapabilitiesInvalidated: () => () => {}
}))
vi.mock('../../orca-profiles/cloud-auth/profile-cloud-auth-config', () => ({
  getOrcaCloudAuthConfig: () => ({ configured: true, config: {} })
}))
const hostPublicKeyB64 = Buffer.alloc(32, 1).toString('base64')
const hostKey = Buffer.alloc(32, 2).toString('base64url')
const deviceKey = Buffer.alloc(32, 3).toString('base64url')
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The pairing fixture supplies machine identity and key accessors.
const server = {
  publishedComputerName: async () => 'Studio',
  getE2EEPublicKey: () => hostPublicKeyB64,
  getE2EEKeypair: () => ({ publicKeyB64: hostPublicKeyB64 })
} as OrcaRuntimeRpcServer
const binding = {
  hostKey,
  hostPublicKeyB64,
  hostId: digest(hostPublicKeyB64).slice(0, 16),
  deviceKey,
  deviceId: digest(deviceKey),
  grantId: 'claim',
  name: 'Laptop'
}
const grant = { ...binding, environmentId: 'desk' }
let service: DesktopService | undefined
afterEach(() => {
  service?.stop()
  vi.useRealTimers()
  vi.restoreAllMocks()
})
function setup(wrong = false) {
  vi.useFakeTimers()
  const invite = { inviteId: 'initial', code: 'one', expiresAt: Date.now() + 600000 }
  const p = {
    ...binding,
    inviteId: invite.inviteId,
    claimId: 'claim',
    deviceName: 'Laptop',
    revision: 0,
    state: 'pending',
    expiresAt: invite.expiresAt,
    deviceId: wrong ? 'wrong' : binding.deviceId
  }
  let state = 'pending'
  const local: DesktopApi['local'] = { secret: '', grants: [], revocations: [] }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The in-memory fixture implements the session API and never opens a transport.
  const api = {
    local,
    publicKey: hostKey,
    config: { relayDirectorUrl: 'https://relay.test' },
    current: () => true,
    save: async () => {},
    call: async (
      action: string,
      data: { approve?: boolean; claimId?: string; inviteId?: string }
    ) => {
      switch (action) {
        case 'create':
          return invite
        case 'status':
          return { ...p, inviteId: data.inviteId, state }
        case 'incoming':
          return { grantIds: [] }
        case 'decide':
          state = data.approve ? 'approved' : 'denied'
          return {
            ...p,
            state,
            revision: 1,
            nextInvite: { ...invite, inviteId: 'next', code: 'two' }
          }
        case 'revoke':
          if (data.inviteId === 'old') {
            throw new Error('conflict')
          }
          if (data.claimId === 'lost') {
            throw new Error('forbidden')
          }
          if (data.claimId === 'retry') {
            throw new Error('server_error')
          }
          if (data.claimId === 'claim') {
            state = 'revoked'
          }
          return {}
        default:
          throw new Error('unexpected')
      }
    }
  } as unknown as DesktopApi
  return { local, api, state: () => state }
}
it('holds only the full desktop grant until expiry or explicit retry and clears its error on recovery', async () => {
  const { api, local } = setup()
  local.grants.push(grant)
  const session = new DesktopService(api, server)
  service = session
  const dial = () => {
    session.connect('desk', hostPublicKeyB64, [])
    return session['controls'].get(grant.grantId)
  }
  const refuse = () => {
    const control = dial()!
    control.failure = 'desktop_account_limit'
    control.close()
  }
  refuse()
  expect((await session.command({ action: 'list' })).devices).toMatchObject([
    { environmentId: 'desk', error: 'desktop_account_limit' }
  ])
  session.retry('other')
  vi.advanceTimersByTime(59_999)
  expect(dial()).toBeUndefined()
  vi.advanceTimersByTime(1)
  refuse()
  expect(dial()).toBeUndefined()
  session.retry('desk')
  expect(dial()).toBeDefined()
  session['connected'](grant.grantId, 'relay')
  const result = await session.command({ action: 'list' })
  expect(result.devices?.[0]?.route).toBe('relay')
  expect(result.devices?.[0]?.error).toBeUndefined()
  expect(local.grants).toEqual([grant])
  expect(local.revocations).toEqual([])
})

it('lets a manual retry rendezvous after both sides hit 4005 without redialing on every host poll', async () => {
  const host = setup()
  const device = setup()
  const relay = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  await once(relay, 'listening')
  const address = relay.address()
  if (!address || typeof address === 'string') {
    throw new Error('no listener')
  }
  let full = true
  let incomingUntil = 0
  const hostLeases: number[] = []
  const deviceWaiting = Promise.withResolvers<void>()
  const waiting = new Map<string, WebSocket>()
  relay.on('connection', (ws) => {
    ws.once('message', (raw) => {
      if (full) {
        return ws.close(4005)
      }
      waiting.set(JSON.parse(String(raw)).ticket, ws)
      if (waiting.has('device')) {
        deviceWaiting.resolve()
      }
      if (waiting.size === 2) {
        for (const socket of waiting.values()) {
          socket.send(JSON.stringify({ type: 'leased', nonce: 'next' }))
          socket.send(JSON.stringify({ type: 'ready' }))
        }
      }
    })
    ws.send(JSON.stringify({ type: 'challenge', nonce: 'first' }))
  })
  for (const side of [host, device]) {
    side.local.grants.push(side === host ? binding : grant)
    Object.assign(side.api, {
      config: { relayDirectorUrl: `http://127.0.0.1:${address.port}` },
      sign: () => new Uint8Array(64),
      call: async (action: string) => {
        if (action === 'incoming') {
          return { grantIds: performance.now() < incomingUntil ? [grant.grantId] : [] }
        }
        if (action !== 'lease') {
          throw new Error('unexpected request')
        }
        if (side === device) {
          incomingUntil = performance.now() + 15_000
        } else {
          hostLeases.push(performance.now())
        }
        return {
          ticket: side === host ? 'host' : 'device',
          serverNow: 0,
          planExpiresAt: 30000,
          expiresAt: 30000
        }
      }
    })
  }
  const hostDenied = Promise.withResolvers<void>()
  const ready = Promise.withResolvers<void>()
  vi.spyOn(desktopHost, 'serveDesktop').mockImplementation(async (control) => {
    if (full) {
      control.signal.addEventListener('abort', () => hostDenied.resolve(), { once: true })
    }
    await control.open()
    ready.resolve()
  })
  const client = new DesktopService(device.api, server)
  service = client
  const dial = () => {
    client.connect('desk', hostPublicKeyB64, [])
    return client['controls'].get(grant.grantId)!.open()
  }
  const denied = expect(dial()).rejects.toThrow('desktop_account_limit')
  const listener = new DesktopService(host.api, server)
  try {
    await Promise.all([denied, hostDenied.promise])
    expect(listener['holds'].get(grant.grantId)?.error).toBe('desktop_account_limit')
    full = false
    client.retry('desk')
    const retry = dial()
    await deviceWaiting.promise
    await vi.advanceTimersByTimeAsync(4_000)
    expect(hostLeases).toEqual([0])
    await vi.advanceTimersByTimeAsync(2_000)
    expect(hostLeases).toEqual([0, 6_000])
    await Promise.all([retry, ready.promise])
  } finally {
    listener.stop()
    client.stop()
    relay.close()
  }
})

it('approves the bound claim in the main process without an open dialog, rotates once and rejects renderer decisions', async () => {
  const { api, local, state } = setup()
  service = new DesktopService(api, server)
  expect((await service.command({ action: 'create' })).invite?.code).toBe('one')
  await expect(service.command(JSON.parse('{"action":"decide","approve":true}'))).rejects.toThrow(
    'forbidden'
  )
  await vi.advanceTimersByTimeAsync(2000)
  expect(state()).toBe('approved')
  expect(local.grants).toEqual([binding])
  expect((await service.command({ action: 'create' })).invite?.code).toBe('two')
  service.suspend()
  expect(local.inviteId).toBeUndefined()
  expect(local.grants).toHaveLength(1)
})
it('declines a mismatched device instead of creating a grant', async () => {
  const { api, local, state } = setup(true)
  service = new DesktopService(api, server)
  await service.command({ action: 'create' })
  await vi.advanceTimersByTimeAsync(2000)
  expect(state()).toBe('denied')
  expect(local.grants).toEqual([])
})
it('retires stale revocations and converts an approved invitation into a grant revocation despite a retrying record', async () => {
  const { api, local, state } = setup()
  local.grants.push(binding)
  local.revocations.push({ claimId: 'retry' }, { claimId: 'lost' }, { inviteId: 'old' })
  service = new DesktopService(api, server)
  await vi.advanceTimersByTimeAsync(0)
  expect(local.grants).toEqual([])
  expect(local.revocations).toEqual([{ claimId: 'retry' }])
  expect(state()).toBe('revoked')
})
it('prevents re-entry immediately after local removal even if the remote revoke has failed', async () => {
  const { api, local } = setup()
  local.grants.push({ ...grant, grantId: 'retry' })
  service = new DesktopService(api, server)
  expect(service.connect('desk', hostPublicKeyB64, [])).toBeDefined()
  vi.useRealTimers()
  const removed = service.command({ action: 'revoke', id: 'retry' })
  expect(service.connect('desk', hostPublicKeyB64, [])).toBeUndefined()
  await removed
  expect(local.revocations).toEqual([{ claimId: 'retry' }])
})
it.each(['quit', 'update'])(
  'keeps authorized access on lock and cancelled quit, restores after sleep until %s',
  async (exit) => {
    const { api, local } = setup()
    local.grants.push(grant)
    vi.spyOn(DesktopApi, 'open').mockResolvedValue(api)
    installDesktopRemote(server, 'unused')
    await vi.advanceTimersByTimeAsync(0)
    const open = () => desktopLinks.open?.('desk', hostPublicKeyB64, [])
    powerMonitor.emit('lock-screen')
    app.emit('before-quit')
    expect(open()).toBeDefined()
    powerMonitor.emit('suspend')
    expect(open()).toBeUndefined()
    powerMonitor.emit('resume')
    await vi.advanceTimersByTimeAsync(0)
    expect(open()).toBeDefined()
    if (exit === 'quit') {
      app.emit('will-quit')
    } else {
      desktopLinks.shutdown?.()
    }
    expect(open()).toBeUndefined()
  }
)
it('allocates a unique name inside the catalog write without replacing the existing machine', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'desktop-names-'))
  try {
    const names = [1, 2, 3].map(
      (i) =>
        addEnvironmentFromPairingCode(dir, {
          pairingCode: '',
          name: 'MacBook Pro',
          desktop: {
            id: randomUUID(),
            grantId: randomUUID(),
            hostPublicKeyB64: Buffer.alloc(32, i).toString('base64')
          }
        }).name
    )
    expect(names).toEqual(['MacBook Pro', 'MacBook Pro 2', 'MacBook Pro 3'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
it('forbids nested hosts and pairing everywhere, bulk transfer and previews only on desktop relay', () => {
  const ws = {}
  relaySockets.add(ws)
  const id = 'desktop:test'
  expect(deniedDesktopRequest(id, { method: 'pairing.create' })).toBe(true)
  expect(deniedDesktopRequest(id, { method: 'terminal.open', executionHost: 'remote' })).toBe(true)
  for (const method of [
    'readDocPreview',
    'readPreview',
    'readTerminalArtifactPreview',
    'writeBase64',
    'readChunk',
    'copy',
    'upload',
    'download'
  ]) {
    const request = { method: `files.${method}` }
    expect(deniedDesktopRequest(id, request, ws)).toBe(true)
    expect(deniedDesktopRequest(id, request, {})).toBe(false)
    expect(deniedDesktopRequest('mobile', request, ws)).toBe(false)
  }
  expect(deniedDesktopRequest(id, { method: 'files.writeText' }, ws)).toBe(false)
})

it('measures the bounded relay payload without negotiating another transport', async () => {
  const signal = new AbortController()
  const serve = serveProbe(signal.signal, () => false, vi.fn())
  let bytes = 0
  const client = probeClient((message) => {
    serve(JSON.parse(message), (value) => {
      bytes += value.length - value.indexOf(':') - 1
      client.receive(value)
    })
  }, vi.fn())
  try {
    const result = await client.run('relay', signal.signal)
    expect(bytes).toBe(2097157)
    expect(result).toMatchObject({ ms: expect.any(Number), mbps: expect.any(Number) })
  } finally {
    signal.abort()
  }
})

it('reports remote queue congestion separately from an unavailable peer', async () => {
  const controller = new AbortController()
  const serve = serveProbe(controller.signal, () => true, vi.fn())
  const client = probeClient(
    (message) => serve(JSON.parse(message), (value) => client.receive(value)),
    vi.fn()
  )
  try {
    expect(await client.run('relay', controller.signal)).toBe('busy')
  } finally {
    controller.abort()
  }
})

it.each([1000, 5000, 15000])(
  'keeps a single first control until a host is ready after %i ms',
  async (readyAt) => {
    const { api, local } = setup()
    const relay = new WebSocketServer({ host: '127.0.0.1', port: 0 })
    await once(relay, 'listening')
    try {
      const address = relay.address()
      if (!address || typeof address === 'string') {
        throw new Error('no listener')
      }
      relay.on('connection', (ws) => {
        ws.once('message', () => {
          ws.send(JSON.stringify({ type: 'leased', nonce: 'next' }))
          ws.send(JSON.stringify({ type: 'ready' }))
        })
        ws.send(JSON.stringify({ type: 'challenge', nonce: 'first' }))
      })
      local.grants.push(grant)
      Object.assign(api, {
        config: { relayDirectorUrl: `http://127.0.0.1:${address.port}` },
        sign: () => new Uint8Array(64),
        call: async (action: string) => {
          if (action !== 'lease') {
            throw new Error('unexpected')
          }
          if (performance.now() < readyAt) {
            throw new Error('peer_offline')
          }
          return { ticket: 'fixture', serverNow: 0, planExpiresAt: 30000, expiresAt: 30000 }
        }
      })
      service = new DesktopService(api, server)
      service['startFirst'](grant)
      expect(service.pairing('desk')).toBe(true)
      service.connect('desk', hostPublicKeyB64, [])
      const control = service['controls'].get('claim')!
      const opened = control.open()
      await vi.advanceTimersByTimeAsync(readyAt === 1000 ? 2000 : readyAt === 5000 ? 6000 : 30000)
      await expect(opened).resolves.toHaveProperty('data')
      expect(service['controls'].get('claim')).toBe(control)
      expect(relay.clients.size).toBe(1)
      service['connected'](grant.grantId, 'relay')
      expect(service.pairing('desk')).toBe(false)
    } finally {
      service?.stop()
      for (const ws of relay.clients) {
        ws.terminate()
      }
      relay.close()
    }
  }
)

it('enforces local route changes on live grants and consumes a manual retry only once', async () => {
  const { api, local } = setup()
  local.grants.push(grant)
  local.routes = { direct: false, peer: false, relay: true }
  const session = new DesktopService(api, server)
  service = session
  const connect = () => {
    session.connect('desk', hostPublicKeyB64, [])
    return session['controls'].get(grant.grantId)
  }
  const active = connect()!
  session['connected'](grant.grantId, 'relay')
  expect(
    (await session.command({ action: 'setRoute', route: 'peer', allowed: true })).reconnect
  ).toEqual([])
  expect(active.signal.aborted).toBe(false)
  const retry = () => session.command({ action: 'reconnect', id: grant.grantId })
  expect((await Promise.all([retry(), retry()])).map((r) => r.reconnect)).toEqual([['desk'], []])
  expect(active.signal.aborted).toBe(true)
  const fallback = connect()!
  session['connected'](grant.grantId, 'relay')
  expect((await retry()).reconnect).toEqual([])
  expect(
    (await session.command({ action: 'setRoute', route: 'relay', allowed: false })).reconnect
  ).toEqual(['desk'])
  expect(fallback.signal.aborted).toBe(true)
  const peer = connect()!
  session['connected'](grant.grantId, 'peer')
  expect(
    (await session.command({ action: 'setRoute', route: 'peer', allowed: false })).reconnect
  ).toEqual([])
  expect(peer.signal.aborted).toBe(true)
  expect(connect()).toBeUndefined()
})

it('releases a repeated fetch failure hold on proxy change', async () => {
  const { api, local } = setup()
  local.grants.push(grant)
  Object.assign(api, {
    config: { apiBaseUrl: 'https://api.invalid', relayDirectorUrl: 'https://relay.invalid' },
    call: async () => {
      throw new Error('fetch failed')
    }
  })
  vi.spyOn(DesktopApi, 'open').mockResolvedValue(api)
  let route = 'PROXY localhost:1234'
  const { setDefaultProxySessionResolver } =
    await import('../../network/electron-default-proxy-session')
  setDefaultProxySessionResolver(() => ({
    resolveProxy: async () => route,
    setProxy: async () => {}
  }))
  try {
    installDesktopRemote(server, 'unused')
    await vi.advanceTimersByTimeAsync(6000)
    const open = () => desktopLinks.open?.('desk', hostPublicKeyB64, [])
    const dial = () => {
      const done = Promise.withResolvers<void>()
      const result = open()!({
        onTransportOpen() {},
        onAuthenticating() {},
        onAuthenticated() {},
        onAnswer() {},
        onText() {},
        onBinary() {},
        onClosed() {
          done.resolve()
        }
      })
      return { result, closed: done.promise }
    }
    await dial().closed
    expect(dial().result).toMatchObject({ ok: false, error: { code: 'unavailable' } })
    await vi.advanceTimersByTimeAsync(2000)
    await dial().closed
    await vi.advanceTimersByTimeAsync(0)
    route = 'DIRECT'
    await vi.advanceTimersByTimeAsync(2000)
    const recovered = dial()
    expect(recovered.result.ok).toBe(true)
    await recovered.closed
  } finally {
    desktopLinks.shutdown?.()
    setDefaultProxySessionResolver(null)
  }
})

it('does not infer an outgoing dial or a current route from an incoming control and its previous route', async () => {
  const { api, local } = setup()
  const incoming = { ...binding, lastRoute: 'peer' as const }
  local.grants.push(incoming)
  service = new DesktopService(api, server)
  service['track'](incoming, new DesktopControl(api, incoming))
  expect((await service.command({ action: 'list' })).devices).toMatchObject([
    { id: 'claim', connecting: false, route: undefined }
  ])
  await service.command({ action: 'revoke', id: 'claim' })
  expect((await service.command({ action: 'list' })).devices).toEqual([])
})

it('stops a shared agent’s relay test for no switch of this account, and its P2P test for P2P', async () => {
  const { api } = setup()
  const session = new DesktopService(api, server)
  service = session
  const before = desktopLinks.sharedHost
  let finish = () => {}
  desktopLinks.sharedHost = (id) =>
    id === 'share'
      ? {
          live: () => true,
          signal: new AbortController().signal,
          probe: (_route, signal) =>
            new Promise((resolve, reject) => {
              finish = () => resolve({ ms: 1, mbps: 1 })
              signal.addEventListener('abort', () => reject(new Error('cancelled')))
            })
        }
      : undefined
  const test = async (id: string, route: 'peer' | 'relay') => {
    const probe = session.command({ action: 'measure', id, route, token: route })
    await session.command({ action: 'setRoute', route, allowed: false })
    finish()
    return (await probe).probe
  }
  try {
    expect(await test('share', 'relay')).toEqual({ ms: 1, mbps: 1 })
    expect(await test('share', 'peer')).toBe('failed')
    // One link for every share takes no tests: that is no reason to update anything.
    expect(await test('unknown', 'relay')).toBe('failed')
  } finally {
    desktopLinks.sharedHost = before
  }
})

it('tells the host a test is over even when the link has too much waiting for anything else', async () => {
  const sent: [string, boolean | undefined][] = []
  const client = probeClient(
    (message, last) => {
      sent.push([message, last])
      if (!last) {
        throw new Error('busy')
      }
    },
    vi.fn(),
    { counted: true }
  )
  expect(await client.run('relay', new AbortController().signal)).toBe('busy')
  expect(sent.map(([message, last]) => [JSON.parse(message).stop, last])).toEqual([
    [undefined, undefined],
    [true, true]
  ])
})
