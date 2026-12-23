import { phoneStats, type Attempt } from '../../../apimes/p2p/phone-stats'
import type { DirectSocketSource } from '../transports/websocket/ws-transport'
import type { WebSocket } from 'ws'
import type { PeerSocket } from '../../../../shared/apimes/p2p/peer-socket'
import type { DeviceRegistry } from '../server/pairing/device-registry'
import type { AuthenticatedMobileSocket, MobileSocketWiring } from './mobile-socket-wiring'
import { loadP2pDiagnosticsPort } from '../../../apimes/p2p/p2p-diagnostics-port'

export const signalingOwners = new Map<string, Pick<MobileSocketWiring, 'attachTransport'>>()
export function registerSignaling(
  socket: AuthenticatedMobileSocket,
  owner: MobileSocketWiring,
  registry: DeviceRegistry
) {
  signalingOwners.set(socket.connectionId, owner)
  phoneStats.authenticated(socket, () => registry.getDevice(socket.device.deviceId))
}
export function unregisterSignaling(connection: string) {
  signalingOwners.delete(connection)
  phoneStats.closed(connection)
}
const peers = new Map<string, PeerSocket>()

let access = new AbortController()

export function peerAccessSignal(): AbortSignal {
  return access.signal
}

export function setPeerAccess(next: boolean) {
  if (next && access.signal.aborted) {
    access = new AbortController()
  }
  if (!next) {
    access.abort()
    for (const socket of peers.values()) {
      socket.close()
    }
  }
}

export async function openPeer(device: string, connection: string, offer: string) {
  const attempt = phoneStats.start('session', connection)
  try {
    return await negotiate(device, connection, offer, attempt)
  } catch (error) {
    attempt.end('other')
    throw error
  }
}
async function negotiate(device: string, connection: string, offer: string, attempt: Attempt) {
  const signal = peerAccessSignal()
  if (signal.aborted) {
    attempt.end()
    return null
  }
  const owner = signalingOwners.get(connection)
  const port = await loadP2pDiagnosticsPort()
  if (
    signal.aborted ||
    !owner ||
    !port?.session ||
    signalingOwners.get(connection) !== owner ||
    peers.size >= 8
  ) {
    attempt.end(!port?.session ? 'unsupported' : peers.size >= 8 ? 'busy' : 'other')
    return null
  }
  const attach = (socket: PeerSocket) => {
    if (signal.aborted || signalingOwners.get(connection) !== owner || peers.size >= 8) {
      attempt.end(peers.size >= 8 ? 'busy' : 'other')
      throw new Error('Session expired')
    }
    peers.get(device)?.close()
    peers.set(device, socket)
    const ws = socket
    const deadline = setTimeout(() => {
      attempt.end('timeout')
      socket.close()
    }, 30000)
    const detach = owner.attachTransport(
      {
        onMessage(handler) {
          socket.onmessage = ({ data }) => handler(data, () => {}, ws)
        },
        onConnectionClose(handler) {
          socket.onclose = () => {
            clearTimeout(deadline)
            if (peers.get(device) === socket) {
              peers.delete(device)
            }
            detach()
            handler(device, ws, false)
          }
        },
        setClientId() {
          clearTimeout(deadline)
        },
        terminateClientConnections(id) {
          if (id !== device) {
            return 0
          }
          socket.close()
          return 1
        }
      },
      () => ({ transport: 'direct', offComputer: true, peerDeviceId: device })
    )
  }
  return port.session(offer, attach, attempt)
}

export type MobileSocketTransportMetadata =
  | (DirectSocketSource & { peerDeviceId?: string })
  | {
      transport: 'relay'
      relayHostId: string
      relayDeviceId: string
      basisConnId: string
      credentialKind: 'invite' | 'resume'
    }

export type SessionSocket = WebSocket | PeerSocket
