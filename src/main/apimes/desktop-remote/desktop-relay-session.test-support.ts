import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import nacl from 'tweetnacl'
import { WebSocketServer, type WebSocket } from 'ws'
import { AuthorizationUnavailable } from './desktop-authorization-response'
import { DesktopControl } from './desktop-control'
import { desktopOpener } from './desktop-client'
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
import { DESKTOP_ENDPOINT, type DesktopRoute } from '../../../shared/apimes/desktop-remote'
import type { PeerSocket } from '../../../shared/apimes/p2p/peer-socket'

export async function fixture(
  cleanup: Set<() => void | Promise<void>>,
  continuity = false,
  capability = 'desktopResumeV2'
) {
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
    let serial = 0
    ws.on('message', (raw, binary) => {
      if (binary) {
        pair.find((other) => other !== ws)?.send(raw)
        ws.send(JSON.stringify({ type: 'credit' }))
        return
      }
      ws.send(
        JSON.stringify({
          type: 'leased',
          nonce: `next${++serial}`,
          requestId: JSON.parse(String(raw)).requestId
        })
      )
      if (!pair.includes(ws)) {
        pair.push(ws)
        if (pair.length === 2) {
          for (const end of pair) {
            end.send(JSON.stringify({ type: 'ready' }))
          }
        }
      }
    })
    ws.send(JSON.stringify({ type: 'challenge', nonce: 'initial', [capability]: continuity }))
  })
  function drop() {
    for (const end of pair) {
      end.terminate()
    }
    pair = []
  }
  const registry = new DeviceRegistry(dir)
  const requests: string[] = []
  const service = {
    hostOnlineMs: 30000,
    hostDown: false,
    ticketMs: 30000,
    deviceRenews: continuity,
    hostRenews: continuity,
    nightlyDevice: false,
    answer: (_method: string, _socket: object): unknown => 'received'
  }
  const wiring = new MobileSocketWiring({
    deviceRegistry: registry,
    e2eeKeypair: key,
    onBinary() {},
    onClose() {},
    onText({ ws }, raw, reply) {
      const { id, method } = JSON.parse(raw)
      requests.push(method)
      if (method === 'repo.remove' || (method === 'repo.list' && requests.length === 2)) {
        drop()
        if (!continuity) {
          return
        }
      }
      const result = service.answer(method, ws)
      reply(JSON.stringify({ id, ok: true, _meta: { runtimeId: 'fixture' }, result }))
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
  const make = (expiresAt = service.ticketMs, asHost = false) => {
    const control = new DesktopControl(
      {
        ...api,
        authority: continuity
          ? {
              enabled: () => (asHost ? service.hostRenews : service.deviceRenews),
              async request(action, body, operationId) {
                if (asHost && service.hostDown) {
                  throw new AuthorizationUnavailable()
                }
                if (action === 'watch') {
                  return { serverNow: 0, changed: false }
                }
                return {
                  ...body,
                  operationId,
                  side: asHost ? 'host' : 'device',
                  serverNow: 0,
                  expiresAt: asHost ? service.hostOnlineMs : 30000,
                  planExpiresAt: 90000,
                  offlineUntil: 90000
                }
              }
            }
          : undefined,
        call: async () => ({ ...(await api.call()), expiresAt })
      },
      grant,
      asHost ? key : undefined
    )
    if (service.nightlyDevice && !asHost) {
      // It looks only for the earlier capability name.
      Object.defineProperty(control, 'correlated', { get: () => false, set() {} })
    }
    cleanup.add(control.close)
    return control
  }
  function startHost() {
    const control = make(service.ticketMs, true)
    void serveDesktop(control, server, () => {}, {
      current: () => true,
      local: { secret: '', grants: [grant], revocations: [] },
      save: async () => {}
    })
    return control
  }
  const states: string[] = []
  const hosts: DesktopControl[] = []
  const devices: DesktopControl[] = []
  function shared(legacy = false, plan: DesktopRoute[] = ['relay']) {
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
          hosts.push(startHost())
        }
        const control = make()
        devices.push(control)
        return desktopOpener(control, caps, plan, () => {})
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
  // The network under both ends is gone: sockets stay open and nothing arrives.
  const strand = () => {
    relay.clients.forEach((ws) => ws.pause())
    pair = []
  }
  const revoke = () => relay.clients.forEach((ws) => ws.close(4004))
  return {
    states,
    shared,
    requests,
    startHost,
    make,
    drop,
    revoke,
    hosts,
    devices,
    service,
    strand,
    wiring
  }
}
