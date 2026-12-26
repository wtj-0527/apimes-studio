import { describeRoutes, supportsResume } from './desktop-routes'
import { sanitizeDeviceLabel } from '../../../shared/remote-runtime/pairing/device-key-proof'
import type { DesktopApi } from './desktop-api'
import { serveProbe } from './desktop-probe'
import { networkInterfaces } from 'node:os'
import { desktopRelays, relaySockets, desktopVideoSenders } from './desktop-video'
import { answerPeer } from '../../host/electron-peer-session'
import type { PeerSocket } from '../../../shared/apimes/p2p/peer-socket'
import type { OrcaRuntimeRpcServer } from '../../runtime/rpc/server/runtime-rpc'
import { E2EEChannel } from '../../runtime/rpc/mobile/e2ee/e2ee-channel'
import { toAuthenticatedDevice } from '../../runtime/rpc/server/pairing/device-principal'
import type { DeviceEntry } from '../../runtime/rpc/server/pairing/device-entry'
import type { DesktopControl } from './desktop-control'
import type { DesktopRoute } from '../../../shared/apimes/desktop-remote'

type DesktopServer = Pick<
  OrcaRuntimeRpcServer,
  | 'getDeviceRegistry'
  | 'getMobileSocketWiring'
  | 'getE2EEKeypair'
  | 'getWebSocketEndpoint'
  | 'getBoundWebSocketHost'
>
function addresses(server: DesktopServer) {
  const endpoint = server.getWebSocketEndpoint()
  if (!endpoint) {
    return []
  }
  const port = new URL(endpoint).port
  const bound = server.getBoundWebSocketHost()
  return Object.values(networkInterfaces())
    .flatMap((list) => list ?? [])
    .filter(
      (a) =>
        !a.internal &&
        a.family === 'IPv4' &&
        (bound === '0.0.0.0' || bound === '::' || bound === a.address)
    )
    .slice(0, 6)
    .map((a) => `ws://${a.address}:${port}`)
}
export async function serveDesktop(
  control: DesktopControl,
  server: DesktopServer,
  onRoute: (route: DesktopRoute) => void,
  api: Pick<DesktopApi, 'current' | 'local' | 'save'>
) {
  const { signaling, data } = await control.open()
  control.stage = 'signal_hello'
  const { grant, signal, live, close } = control
  const registry = server.getDeviceRegistry(),
    wiring = server.getMobileSocketWiring(),
    key = server.getE2EEKeypair()
  if (!registry || !wiring || !key || !live() || grant.hostPublicKeyB64 !== key.publicKeyB64) {
    return close()
  }
  const deviceId = `desktop:${grant.grantId}`
  relaySockets.add(data)
  desktopRelays.set(deviceId, control.congested)
  const publicKey = Buffer.from(grant.deviceKey, 'base64url').toString('base64')
  const entry: DeviceEntry = {
    deviceId,
    scope: 'runtime',
    name: grant.name,
    pairedAt: Date.now(),
    lastSeenAt: Date.now(),
    credentialKind: 'device-key',
    devicePublicKeyB64: publicKey
  }
  let selected: DesktopRoute | undefined
  let peer: PeerSocket | undefined
  let authenticated = false
  function connected(name?: string) {
    authenticated = true
    grant.lastConnectedAt = Date.now()
    grant.lastRoute = selected ?? grant.lastRoute
    if (name) {
      grant.reportedName = sanitizeDeviceLabel(name, grant.reportedName ?? grant.name)
    }
  }
  signal.addEventListener(
    'abort',
    () => {
      desktopRelays.delete(deviceId)
      wiring.closeSockets((s) => s.device.deviceId === deviceId)
      if (authenticated && api.current() && api.local.grants.includes(grant)) {
        grant.lastConnectedAt = Date.now()
        grant.lastRoute = selected ?? grant.lastRoute
        void api.save().catch(() => {})
      }
    },
    { once: true }
  )
  const attach = (socket: PeerSocket, route: DesktopRoute) => {
    if (!live()) {
      return socket.close()
    }
    const detach = wiring.attachTransport(
      {
        onMessage(handler) {
          socket.onmessage = ({ data: message }) => {
            if (live()) {
              handler(message, () => {}, socket)
            } else {
              close()
            }
          }
        },
        onConnectionClose(handler) {
          socket.onclose = () => {
            detach()
            handler(deviceId, socket, false)
            if (route === 'peer' && selected === 'peer') {
              close()
            }
          }
        },
        setClientId() {
          control.stage = 'active'
          control.connected(route)
          selected = route
          if (route === 'peer') {
            desktopRelays.delete(deviceId)
          }
          onRoute(route)
        },
        terminateClientConnections(id) {
          if (id !== deviceId) {
            return 0
          }
          close()
          return 1
        }
      },
      () => ({ transport: 'direct', offComputer: true, peerDeviceId: deviceId })
    )
  }
  const channel = new E2EEChannel(signaling, {
    requireV2: true,
    transportContext: { transport: 'relay', relayHostId: grant.hostId },
    serverSecretKey: key.secretKey,
    resolveAuthenticatedDevice: () => null,
    resolveAuthenticatedDeviceKey: (id) =>
      id === deviceId && live()
        ? { kind: 'found', device: toAuthenticatedDevice(entry), devicePublicKeyB64: publicKey }
        : { kind: 'refused' },
    onReady: () => {
      control.stage = 'route_selection'
      registry.bindDesktop(entry, live, signal, connected)
    },
    onError: () => control.stopWith('signal_error')
  })
  signal.addEventListener('abort', () => channel.destroy(), { once: true })
  signaling.onmessage = ({ data: frame }) => {
    // Relay rendezvous can pair a resumed host with a fresh client after one lease expires.
    if (selected && typeof frame === 'string' && frame.length <= 8192 && frame.startsWith('{')) {
      try {
        if (JSON.parse(frame).type === 'e2ee_hello') {
          return control.stopWith('signal_session_replaced')
        }
      } catch {
        // Let the channel handle malformed input.
      }
    }
    channel.handleRawMessage(frame)
  }
  const probe = serveProbe(signal, control.probeBusy)
  channel.onMessage((raw, reply, sendBinary) => {
    if (!live()) {
      return close()
    }
    try {
      const msg = JSON.parse(raw)
      if (selected) {
        if (msg.method === 'probe') {
          return probe(msg, reply)
        }
        return close()
      }
      if (msg.method === 'relay') {
        control.route = 'relay'
        selected = 'relay'
        attach(data, 'relay')
        peer?.close()
        desktopRelays.set(deviceId, control.congested)
        desktopVideoSenders.set(data, sendBinary)
        reply('true')
        return
      }
      if (msg.method === 'addresses') {
        control.resumable = supportsResume(msg)
        reply(JSON.stringify(describeRoutes(addresses(server), msg)))
        return
      }
      if (msg.method === 'direct') {
        control.stage = 'active'
        control.connected('direct')
        selected = 'direct'
        peer?.close()
        desktopRelays.delete(deviceId)
        onRoute('direct')
        reply('true')
        return
      }
      if (
        msg.method !== 'peer' ||
        peer ||
        typeof msg.offerSdp !== 'string' ||
        msg.offerSdp.length > 65536
      ) {
        return close()
      }
      void answerPeer(msg.offerSdp, (s) => {
        if (selected) {
          return s.close()
        }
        peer = s
        control.bindPeer(s)
        attach(s, 'peer')
      })
        .then((answer) => {
          if (live()) {
            reply(JSON.stringify(answer))
          }
        })
        .catch(() => {
          if (live()) {
            reply('null')
          }
        })
    } catch {
      close()
    }
  })
}

export function hostGrants(api: DesktopApi, publicKey: string) {
  return api.local.grants.filter(
    (g) =>
      !g.pending &&
      !g.environmentId &&
      g.hostPublicKeyB64 === publicKey &&
      g.hostKey === api.publicKey
  )
}
