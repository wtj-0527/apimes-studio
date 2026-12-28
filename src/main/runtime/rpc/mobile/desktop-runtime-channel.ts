import type { E2EEChannel } from './e2ee/e2ee-channel'
import { PeerSocket } from '../../../../shared/apimes/p2p/peer-socket'
import type { AuthenticatedMobileSocket } from './mobile-socket-transport'
import type { RpcBinarySender } from '../transports/rpc-binary-sender'
import type { SessionSocket } from './peer-session'

export type Runtime = {
  socket: SessionSocket
  activate: () => void
  text: (value: string, send: (s: string) => void, binary: RpcBinarySender) => void
  binary: (value: Uint8Array) => void
}
type Handler = (
  socket: AuthenticatedMobileSocket,
  runtime: Runtime
) => { text: (s: string, reply: (s: string) => void) => void; close: () => void }
type Options = {
  onText: (
    socket: AuthenticatedMobileSocket,
    body: string,
    reply: (s: string) => void,
    binary: RpcBinarySender
  ) => void
  onBinary: (socket: AuthenticatedMobileSocket, bytes: Uint8Array) => void
}
export class DesktopRuntimeChannels {
  private handlers = new Map<
    string,
    ((socket: AuthenticatedMobileSocket) => ReturnType<Handler>) & { signal: AbortSignal }
  >()
  private links = new Map<SessionSocket, ReturnType<Handler>>()
  constructor(
    private options: Options,
    private register: (socket: AuthenticatedMobileSocket) => void,
    private remove: (ws: SessionSocket) => void
  ) {}
  bind(id: string, signal: AbortSignal, handler: Handler, stop: () => void) {
    let logical: AuthenticatedMobileSocket | undefined
    let previous = this.handlers.get(id)
    const ws = new PeerSocket({
      encode: () => '',
      decode: () => null,
      write: stop,
      dispose: () => {
        if (!signal.aborted) {
          stop()
        }
      }
    })
    ws.receive('ready')
    const runtime: Runtime = {
      socket: ws,
      activate: () => {},
      text: (value, send, binary) => {
        if (logical) {
          this.options.onText(logical, value, send, binary)
        }
      },
      binary: (value) => {
        if (logical) {
          this.options.onBinary(logical, value)
        }
      }
    }
    const open = (socket: AuthenticatedMobileSocket) =>
      handler(socket, {
        ...runtime,
        activate: () => {
          if (!logical && !signal.aborted) {
            previous = undefined
            // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the view inherits every member of the socket it wraps.
            logical = Object.create(socket, {
              ws: { value: ws, enumerable: true }
            }) as AuthenticatedMobileSocket
            this.register(logical)
          }
        }
      })
    const owner = Object.assign(open, { signal })
    this.handlers.set(id, owner)
    signal.addEventListener(
      'abort',
      () => {
        if (this.handlers.get(id) === owner) {
          if (previous && !previous.signal.aborted) {
            this.handlers.set(id, previous)
          } else {
            this.handlers.delete(id)
          }
        }
        if (logical) {
          this.remove(ws)
        }
        logical = undefined
        ws.close()
      },
      { once: true }
    )
  }
  open(socket: AuthenticatedMobileSocket) {
    const { transport } = socket
    const carry = transport.transport === 'direct' ? transport.carry : undefined
    const handler = carry ?? this.handlers.get(socket.device.deviceId)
    if (!handler) {
      return false
    }
    this.links.set(socket.ws, handler(socket))
    return true
  }
  get(ws: SessionSocket) {
    return this.links.get(ws)
  }
  close(ws: SessionSocket) {
    const link = this.links.get(ws)
    if (!link) {
      return false
    }
    this.links.delete(ws)
    link.close()
    return true
  }
}

export function mobileIdentity(
  ws: SessionSocket,
  connectionId: string,
  device: AuthenticatedMobileSocket['device'],
  readyChannel: E2EEChannel,
  metadata: AuthenticatedMobileSocket['transport']
): AuthenticatedMobileSocket {
  return {
    ws,
    connectionId,
    device,
    transcriptHashB64: readyChannel.transcriptHashB64,
    // Read/write capabilities through the connection-owned channel; getter-only updates throw and strand capable phones.
    capabilitySource: readyChannel.capabilitySource,
    get clientCapabilities() {
      return readyChannel.capabilitySource.current
    },
    set clientCapabilities(next: AuthenticatedMobileSocket['clientCapabilities']) {
      readyChannel.capabilitySource.replace(next)
    },
    transport: metadata
  }
}
