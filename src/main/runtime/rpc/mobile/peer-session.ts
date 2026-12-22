import type { DirectSocketSource } from '../transports/websocket/ws-transport'
import type { WebSocket } from 'ws'
import type { PeerSocket } from '../../../../shared/apimes/p2p/peer-socket'
import type { MobileSocketWiring } from './mobile-socket-wiring'
import { loadP2pDiagnosticsPort } from '../../../apimes/p2p/p2p-diagnostics-port'

export const signalingOwners = new Map<string, Pick<MobileSocketWiring, 'attachTransport'>>()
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
  const signal = peerAccessSignal()
  if (signal.aborted) {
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
    return null
  }
  return port.session(offer, (socket) => {
    if (signal.aborted || signalingOwners.get(connection) !== owner || peers.size >= 8) {
      throw new Error('Session expired')
    }
    peers.get(device)?.close()
    peers.set(device, socket)
    const ws = socket
    const deadline = setTimeout(() => socket.close(), 30000)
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
  })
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
