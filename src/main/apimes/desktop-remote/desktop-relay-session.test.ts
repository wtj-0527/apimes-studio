import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import nacl from 'tweetnacl'
import { WebSocketServer, type WebSocket } from 'ws'
import {
  legacyController,
  selectLan,
  openLegacy,
  abandonedHello
} from './desktop-replacement.test-support'
import { it, expect, afterEach, vi } from 'vitest'
import { DesktopControl } from './desktop-control'
import { authenticate, desktopOpener } from './desktop-client'
import { serveDesktop } from './desktop-host'
import { MobileSocketWiring } from '../../runtime/rpc/mobile/mobile-socket-wiring'
import { DeviceRegistry } from '../../runtime/rpc/server/pairing/device-registry'
import { E2EEChannel } from '../../runtime/rpc/mobile/e2ee/e2ee-channel'
import { getOrcaCloudAuthConfig } from '../../orca-profiles/cloud-auth/profile-cloud-auth-config'
import { RemoteRuntimeSharedControlConnection } from '../../../shared/remote-runtime/control/remote-runtime-shared-control-connection'
import {
  connectionDiagnostics,
  sharedRequest
} from '../../ipc/runtime-environments/connections/runtime-environment-shared-request'
import { DESKTOP_ENDPOINT } from '../../../shared/apimes/desktop-remote'
import type { PeerSocket } from '../../../shared/apimes/p2p/peer-socket'

const cleanup = new Set<() => void | Promise<void>>()
afterEach(async () => {
  for (const stop of Array.from(cleanup).toReversed()) {
    await stop()
  }
  cleanup.clear()
  vi.useRealTimers()
})

async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), 'desktop-session-'))
  cleanup.add(() => rm(dir, { recursive: true, force: true }))
  const relay = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  cleanup.add(() => {
    for (const socket of relay.clients) {
      socket.terminate()
    }
    relay.close()
  })
  await once(relay, 'listening')
  const address = relay.address()
  if (!address || typeof address === 'string') {
    throw new Error('address')
  }
  const origin = `http://127.0.0.1:${address.port}`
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
  const host = nacl.box.keyPair()
  const device = nacl.sign.keyPair.fromSeed(new Uint8Array(32).fill(7))
  const hostPublicKeyB64 = Buffer.from(host.publicKey).toString('base64')
  const grant = {
    grantId: 'grant',
    hostId: 'AbCdEf0123_-xyZ9',
    hostKey: 'key',
    name: 'fixture',
    hostPublicKeyB64,
    deviceId: 'id',
    deviceKey: Buffer.from(device.publicKey).toString('base64url')
  }
  const key = { ...host, publicKeyB64: hostPublicKeyB64 }
  const api = {
    config: auth.config,
    userId: '1',
    publicKey: grant.deviceKey,
    current: () => true,
    sign: (bytes: Uint8Array) => nacl.sign.detached(bytes, device.secretKey),
    call: async () => ({ serverNow: 0, expiresAt: 30000, planExpiresAt: 30000, ticket: 'fixture' })
  }
  let pair: WebSocket[] = []
  relay.on('connection', (ws) => {
    ws.on('message', (raw, binary) => {
      if (binary) {
        pair.find((other) => other !== ws)?.send(raw)
        ws.send(JSON.stringify({ type: 'credit' }))
        return
      }
      ws.send(JSON.stringify({ type: 'leased', nonce: 'next' }))
      if (!pair.includes(ws)) {
        pair.push(ws)
        if (pair.length === 2) {
          for (const end of pair) {
            end.send(JSON.stringify({ type: 'ready' }))
          }
        }
      }
    })
    ws.send(JSON.stringify({ type: 'challenge', nonce: 'initial' }))
  })
  function drop() {
    for (const end of pair) {
      end.terminate()
    }
    pair = []
  }
  const registry = new DeviceRegistry(dir)
  const requests: string[] = []
  const wiring = new MobileSocketWiring({
    deviceRegistry: registry,
    e2eeKeypair: key,
    onBinary() {},
    onClose() {},
    onText(_, raw, reply) {
      const { id, method } = JSON.parse(raw)
      requests.push(method)
      if (method === 'repo.remove' || (method === 'repo.list' && requests.length === 2)) {
        drop()
        return
      }
      reply(JSON.stringify({ id, ok: true, _meta: { runtimeId: 'fixture' }, result: 'received' }))
    }
  })
  cleanup.add(wiring.dispose)
  const server = {
    getDeviceRegistry: () => registry,
    getMobileSocketWiring: () => wiring,
    getE2EEKeypair: () => key,
    getBoundWebSocketHost: () => null,
    getWebSocketEndpoint: () => null
  }
  const make = (expiresAt = 30000) => {
    const control = new DesktopControl(
      { ...api, call: async () => ({ ...(await api.call()), expiresAt }) },
      grant
    )
    cleanup.add(control.close)
    return control
  }
  function startHost() {
    const control = make()
    void serveDesktop(control, server, () => {}, {
      current: () => true,
      local: { secret: '', grants: [grant], revocations: [] },
      save: async () => {}
    })
    return control
  }
  const states: string[] = []
  function shared(legacy = false) {
    const paired = {
      endpoint: `${DESKTOP_ENDPOINT}fixture`,
      hostPublicKeyB64,
      credential: { kind: 'token' as const, deviceToken: '' }
    }
    const present = connectionDiagnostics('fixture', paired.endpoint)
    const connection = new RemoteRuntimeSharedControlConnection(paired, {
      onDiagnosticsChanged: (raw) => states.push(present(raw).state),
      openChannel: (caps) => {
        if (legacy) {
          void legacyHost(make())
        } else {
          startHost()
        }
        return desktopOpener(make(), caps, ['relay'], () => {})
      }
    })
    cleanup.add(() => connection.close())
    return (method: string) =>
      sharedRequest(connection, () => true, 'fixture', paired, method, undefined, 5000)
  }
  async function legacyHost(control: DesktopControl) {
    const { signaling, data } = await control.open()
    function attach(socket: PeerSocket, signal: boolean) {
      const channel = new E2EEChannel(socket, {
        requireV2: true,
        transportContext: signal
          ? { transport: 'relay', relayHostId: grant.hostId }
          : { transport: 'direct' },
        serverSecretKey: host.secretKey,
        resolveAuthenticatedDevice: () => null,
        resolveAuthenticatedDeviceKey: (deviceId) => ({
          kind: 'found',
          device: {
            deviceId,
            scope: 'runtime',
            clientId: deviceId,
            callerFingerprint: 'fixture',
            credentialRevision: 0
          },
          devicePublicKeyB64: Buffer.from(device.publicKey).toString('base64')
        }),
        onReady() {},
        onError: control.close
      })
      socket.onmessage = (e) => channel.handleRawMessage(e.data)
      control.signal.addEventListener('abort', () => channel.destroy())
      channel.onMessage((raw, reply) => {
        const { method, id } = JSON.parse(raw)
        if (!signal) {
          reply(JSON.stringify({ id, ok: true, _meta: { runtimeId: 'fixture' }, result: 'legacy' }))
          return
        }
        if (method === 'addresses') {
          reply(JSON.stringify({ addresses: [], probe: 1 }))
          return
        }
        if (method === 'relay') {
          attach(data, false)
          reply('true')
        }
      })
    }
    attach(signaling, true)
  }
  return { states, shared, requests, startHost, make, drop }
}

it('rebuilds the encrypted relay for an interrupted read without resending the write', async () => {
  const { shared, requests, states } = await fixture()
  const call = shared()
  expect(await call('repo.list')).toMatchObject({ ok: true })
  states.length = 0
  expect(await call('repo.list')).toMatchObject({ ok: true, result: 'received' })
  expect(states).toContain('reconnecting')
  expect(states).not.toContain('closed')
  expect(states.at(-1)).toBe('ready')
  await expect(call('repo.remove')).rejects.toMatchObject({ code: 'unavailable' })
  expect(await call('repo.list')).toMatchObject({ ok: true })
  expect(requests).toEqual(['repo.list', 'repo.list', 'repo.list', 'repo.remove', 'repo.list'])
})
it('authenticates a new controller against the pre-resume host protocol', async () => {
  const { shared } = await fixture()
  expect(await shared(true)('repo.list')).toMatchObject({ ok: true, result: 'legacy' })
})
it('serves an encrypted request from a pre-resume controller and closes with its relay', async () => {
  const { make, startHost, drop } = await fixture()
  const host = startHost()
  const client = make()
  const { signaling, data } = await client.open()
  const negotiate = await openLegacy(client, signaling, true)
  expect(await negotiate({ method: 'addresses', probe: 1 })).toEqual({ addresses: [], probe: 1 })
  expect(await negotiate({ method: 'relay' })).toBe(true)
  const request = await openLegacy(client, data, false)
  expect(await request({ id: 'legacy', method: 'repo.list' })).toMatchObject({
    id: 'legacy',
    ok: true
  })
  expect(host.resumable).toBe(false)
  const closed = once(host.signal, 'abort')
  drop()
  await closed
})

it('accepts a fresh legacy controller in one handshake after only the device lease expires', async () => {
  vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] })
  const { startHost, make, drop } = await fixture()
  const host = startHost()
  const first = make(1000)
  await selectLan(first)
  await vi.advanceTimersByTimeAsync(1000)
  expect(first.live()).toBe(false)
  expect(host.live()).toBe(true)
  const closed = once(host['ws']!, 'close')
  drop()
  await closed
  await vi.advanceTimersByTimeAsync(250)
  const next = make()
  const { signaling, data } = await next.open()
  expect(await legacyController(signaling, next.grant.hostPublicKeyB64, host.signal)).toBe(true)
  const request = await openLegacy(next, data, false)
  expect(await request({ id: 'fresh', method: 'repo.list' })).toMatchObject({
    id: 'fresh',
    ok: true
  })
  expect(host.resumable).toBe(false)
})

it('keeps encrypted probes working through duplicate hellos and invalid replacement credentials', async () => {
  const { startHost, make } = await fixture()
  const host = startHost()
  const first = make()
  const { signaling, request, hello } = await selectLan(first)
  signaling.send(hello)
  signaling.send(JSON.stringify({ type: 'e2ee_hello', v: 2 }))
  const before = request({ method: 'probe', id: 'before' })
  expect(await Promise.race([before, once(host.signal, 'abort')])).toBe('before:x')
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  await abandonedHello(signaling, hello)
  expect(await request({ method: 'probe', id: 'during' })).toBe('during:x')
  await vi.advanceTimersByTimeAsync(10000)
  const impostor = { grant: first.grant, api: { sign: () => new Uint8Array(64) } }
  await expect(authenticate(impostor, signaling, [], true)).rejects.toThrow('identity')
  expect(await request({ method: 'probe', id: 'after' })).toBe('after:x')
  expect(host.live()).toBe(true)
})
