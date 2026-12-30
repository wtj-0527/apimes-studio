import { recordMobileSighting } from './mobile-socket-sighting'
import { registerSignaling, unregisterSignaling, type SessionSocket } from './peer-session'
import { randomBytes } from 'node:crypto'
import { EPHEMERAL_DEVICE_SWEEP_INTERVAL_MS } from '../server/pairing/ephemeral-device-rows'
import { socketStillAuthenticated, type SocketDeviceStores } from './mobile-socket-device-key'
import { E2EEChannel } from './e2ee/e2ee-channel'
import type { DesktopMobileE2EEV2Session } from './e2ee/mobile-e2ee-v2-desktop-session'
import {
  prepareEarlyRelayE2EESession,
  type PreparedEarlyRelayE2EE
} from './mobile-e2ee-early-session'
import { createMobileDeviceAuthResolvers } from './mobile-device-auth-resolvers'
import {
  createMobileE2EEOutboundMemoryBudget,
  laneOutboundMemoryBudget
} from './e2ee/mobile-e2ee-outbound-memory-budget'
import { DesktopRuntimeChannels, mobileIdentity } from './desktop-runtime-channel'
import type {
  AuthenticatedMobileSocket,
  MobileSocketWiringOptions,
  MobileSocketPayload,
  MobileSocketTransport,
  MobileSocketTransportMetadata
} from './mobile-socket-transport'
import { ShareDirectLinks } from './share-direct-links'
import { RelayLinkLanes } from './relay-link-lanes'
import { countIdleBlockingConnections } from './mobile-socket-idle-passive'

export type { PreparedEarlyRelayE2EE }

export type { AuthenticatedMobileSocket, MobileSocketTransport, MobileSocketTransportMetadata }

// Long enough for a last word to leave; the socket takes and sends nothing else meanwhile.
const NOTICE_FLUSH_MS = 500

export class MobileSocketWiring {
  private closedWith: { code: number; reason: string } | null = null
  private readonly deviceStores: SocketDeviceStores
  private readonly onClose: MobileSocketWiringOptions['onClose']
  private readonly ephemeralSweep: ReturnType<typeof setInterval>
  private readonly channels = new Map<SessionSocket, E2EEChannel>()
  private readonly connectionIds = new Map<SessionSocket, string>()
  private readonly authenticatedSockets = new Map<SessionSocket, AuthenticatedMobileSocket>()
  private readonly transports = new Set<MobileSocketTransport>()
  private readonly transportOf = new WeakMap<SessionSocket, MobileSocketTransport>()
  private readonly leaving = new WeakSet<SessionSocket>()
  private readonly outboundMemoryBudget = createMobileE2EEOutboundMemoryBudget()
  private readonly laneMemoryBudget = laneOutboundMemoryBudget(this.outboundMemoryBudget)
  private readonly lanes: RelayLinkLanes
  private readonly shareLinks: ShareDirectLinks | null

  readonly desktop: DesktopRuntimeChannels
  constructor(private readonly options: MobileSocketWiringOptions) {
    this.deviceStores = { registry: options.deviceRegistry, shares: options.botShareDevices }
    this.desktop = new DesktopRuntimeChannels(
      options,
      (socket) => {
        this.connectionIds.set(socket.ws, socket.connectionId)
        this.authenticatedSockets.set(socket.ws, socket)
        registerSignaling(socket, this, options.deviceRegistry)
        recordMobileSighting(socket, options.deviceRegistry, options.onPaired)
        options.onReady?.(socket)
      },
      (ws) => this.handleClose(ws)
    )
    this.onClose = options.onClose
    this.shareLinks = options.shareDirect
      ? new ShareDirectLinks({
          permits: options.shareDirect,
          wiring: this,
          stillSignedIn: ({ ws, device }) =>
            this.authenticatedSockets.has(ws) &&
            socketStillAuthenticated(this.deviceStores, device),
          onText: options.onText,
          onBinary: options.onBinary
        })
      : null
    this.lanes = new RelayLinkLanes({
      takesLanes: () => !this.closedWith && options.takesLanes?.() === true,
      // At its opening, not its first message: the sign-in deadline starts here.
      onOpened: (ws, metadata) => void this.createChannel(this.lanes, ws, metadata)
    })
    this.attachTransport(this.lanes, (ws) => this.lanes.metadataFor(ws))
    this.ephemeralSweep = setInterval(
      () => this.sweepIdleEphemeralDevices(Date.now()),
      EPHEMERAL_DEVICE_SWEEP_INTERVAL_MS
    )
    // Why: bookkeeping must never hold the process open.
    this.ephemeralSweep.unref?.()
  }

  dispose = (): void => clearInterval(this.ephemeralSweep)

  /** Lanes are turned off: their shares sign in on links of their own. */
  closeLanes(): void {
    this.lanes.closeAll()
  }

  /** Closes each signed-in socket `ended` names, at once, as a revoke closes its device's. `notice` is
   *  the last thing it hears. */
  closeSockets(ended: (socket: AuthenticatedMobileSocket) => boolean, notice?: string): void {
    for (const socket of Array.from(this.authenticatedSockets.values())) {
      if (ended(socket) && !(notice && this.leaveWith(socket, notice))) {
        socket.ws.terminate()
      }
    }
  }

  /** Signs a socket out at once, and closes it when `notice` has had time to go out. */
  private leaveWith({ ws, connectionId }: AuthenticatedMobileSocket, notice: string): boolean {
    let sent = false
    try {
      sent = this.channels.get(ws)?.sendText(notice, 'control') === true
    } catch {
      // A socket that can't be written to is only closed.
    }
    if (!sent) {
      return false
    }
    this.leaving.add(ws)
    // No longer the device's, so a revoke that follows doesn't cut the notice short.
    this.transportOf.get(ws)?.setClientId(ws, `leaving:${connectionId}`)
    this.handleClose(ws)
    setTimeout(() => ws.terminate(), NOTICE_FLUSH_MS)
    return true
  }

  /** Removes idle session-only browser rows and cuts any socket still bound to them. */
  sweepIdleEphemeralDevices(now: number): string[] {
    let removed: string[] = []
    try {
      removed = this.options.deviceRegistry.pruneIdleEphemeralDevices(now, (deviceId) =>
        this.hasAuthenticatedSocket(deviceId)
      )
    } catch (error) {
      console.error('[mobile] Failed to prune idle browser-session devices:', error)
    }
    for (const deviceId of removed) {
      this.terminateDeviceConnections(deviceId)
    }
    return removed
  }

  hasAuthenticatedSocket(deviceId: string): boolean {
    return Array.from(this.authenticatedSockets.values()).some(
      (socket) => socket.device.deviceId === deviceId
    )
  }

  attachTransport(
    transport: MobileSocketTransport,
    getMetadata: (ws: SessionSocket) => MobileSocketTransportMetadata = () => ({
      transport: 'direct'
    })
  ): () => void {
    this.transports.add(transport)
    transport.onMessage((message, _reply, ws) => {
      this.handleRawMessage(transport, ws, message, getMetadata(ws))
    })
    transport.onConnectionClose((_clientId, ws) => this.handleClose(ws))
    let attached = true
    return () => {
      if (!attached) {
        return
      }
      attached = false
      this.transports.delete(transport)
    }
  }

  getConnectionId(ws: SessionSocket): string | undefined {
    return this.connectionIds.get(ws)
  }

  get channelCount(): number {
    return this.channels.size
  }

  get connectionCount(): number {
    return this.connectionIds.size
  }

  /** Connections that keep a managed server from idling out; passive watchers don't, but a
   *  socket still in its handshake does, since it can't have declared itself yet. */
  get idleBlockingConnectionCount(): number {
    return countIdleBlockingConnections(this.connectionIds.keys(), (ws) =>
      this.authenticatedSockets.get(ws)
    )
  }

  /** Closes every socket, direct and relayed, with one code, and every later one the same way. */
  closeAllConnections(code: number, reason: string): void {
    this.closedWith = { code, reason }
    for (const ws of Array.from(this.connectionIds.keys())) {
      try {
        ws.close(code, reason)
      } catch {
        // A socket already torn down needs no close frame.
      }
    }
  }

  terminateDeviceConnections(deviceId: string): number {
    let terminated = 0
    for (const transport of this.transports) {
      terminated += transport.terminateClientConnections(deviceId)
    }
    return terminated
  }

  prepareEarlyRelayE2EE(
    transport: MobileSocketTransport,
    metadata: Extract<MobileSocketTransportMetadata, { transport: 'relay' }>,
    e2eeHelloJson: string
  ): PreparedEarlyRelayE2EE | null {
    return prepareEarlyRelayE2EESession({
      e2eeHelloJson,
      serverSecretKey: this.options.e2eeKeypair.secretKey,
      relayHostId: metadata.relayHostId,
      getClosedWith: () => this.closedWith,
      hasChannel: (ws) => this.channels.has(ws),
      attachSession: (ws, session) => this.createChannel(transport, ws, metadata, session)
    })
  }

  private createChannel(
    transport: MobileSocketTransport,
    ws: SessionSocket,
    metadata: MobileSocketTransportMetadata,
    initialV2Session?: DesktopMobileE2EEV2Session
  ): E2EEChannel {
    const connectionId = randomBytes(8).toString('hex')
    this.connectionIds.set(ws, connectionId)
    this.transportOf.set(ws, transport)
    const channel = new E2EEChannel(ws, {
      serverSecretKey: this.options.e2eeKeypair.secretKey,
      transportContext:
        metadata.transport === 'relay'
          ? { transport: 'relay', relayHostId: metadata.relayHostId }
          : { transport: 'direct' },
      requireV2: metadata.transport === 'relay' || !!metadata.peerDeviceId,
      outboundMemoryBudget:
        metadata.transport === 'relay' && metadata.carrier
          ? this.laneMemoryBudget
          : this.outboundMemoryBudget,
      initialV2Session,
      ...createMobileDeviceAuthResolvers(this.deviceStores, metadata),
      onReady: (readyChannel, device) => {
        const socket = mobileIdentity(ws, connectionId, device, readyChannel, metadata)
        if (this.desktop.open(socket)) {
          transport.setClientId(ws, device.deviceId)
          return
        }
        this.authenticatedSockets.set(ws, socket)
        registerSignaling(socket, this, this.options.deviceRegistry)
        transport.setClientId(ws, device.deviceId)
        recordMobileSighting(socket, this.options.deviceRegistry, this.options.onPaired)
        this.options.onReady?.(socket)
        this.shareLinks?.open(socket, readyChannel)
      },
      onError: (code, reason) => {
        const reportUnpairedDevice = code === 4001 && reason === 'Unauthorized'
        this.channels.get(ws)?.destroy()
        this.channels.delete(ws)
        ws.close(code, reason)
        if (reportUnpairedDevice) {
          try {
            this.options.onUnpairedDeviceAuthFailure?.(metadata)
          } catch (error) {
            // Renderer delivery can throw during teardown; auth cleanup must still win.
            console.error('[mobile] Failed to report unpaired-device auth failure:', error)
          }
        }
      }
    })
    channel.onMessage((plaintext, reply, sendBinary) => {
      const link = this.desktop.get(ws)
      if (link) {
        return link.text(plaintext, reply)
      }
      const socket = this.authenticatedSockets.get(ws)
      const share = this.shareLinks?.get(ws)
      if (!socket || share?.receive(plaintext)) {
        return
      }
      const to = share?.replies(plaintext, reply, sendBinary) ?? { text: reply, binary: sendBinary }
      this.options.onText(socket, plaintext, to.text, to.binary)
    })
    channel.onBinaryMessage((bytes) => {
      const socket = this.authenticatedSockets.get(ws)
      if (socket && !this.lanes.route(socket, bytes, channel.outbound)) {
        this.options.onBinary(socket, bytes)
      }
    })
    this.channels.set(ws, channel)
    return channel
  }

  private handleRawMessage(
    transport: MobileSocketTransport,
    ws: SessionSocket,
    message: MobileSocketPayload,
    metadata: MobileSocketTransportMetadata
  ): void {
    if (this.closedWith) {
      ws.close(this.closedWith.code, this.closedWith.reason)
      return
    }
    if (this.leaving.has(ws)) {
      return
    }
    const socket = this.authenticatedSockets.get(ws)
    if (socket && !socketStillAuthenticated(this.deviceStores, socket.device)) {
      ws.close(4001, 'Unauthorized')
      this.handleClose(ws)
      return
    }
    const channel = this.channels.get(ws) ?? this.createChannel(transport, ws, metadata)
    channel.handleRawMessage(message)
  }

  private handleClose(ws: SessionSocket): void {
    this.lanes.closeLink(ws)
    this.shareLinks?.close(ws)
    const socket = this.authenticatedSockets.get(ws) ?? null
    if (socket) {
      unregisterSignaling(socket.connectionId)
    }
    this.authenticatedSockets.delete(ws)
    this.channels.get(ws)?.destroy()
    this.channels.delete(ws)
    this.connectionIds.delete(ws)
    if (this.desktop.close(ws)) {
      return
    }
    const hasOtherConnections =
      socket !== null &&
      Array.from(this.authenticatedSockets.values()).some(
        (candidate) => candidate.device.deviceId === socket.device.deviceId
      )
    // Session-only idle time starts at disconnect, not connection.
    if (
      socket &&
      !hasOtherConnections &&
      socket.device.deviceToken === undefined &&
      !socket.device.botShare
    ) {
      this.options.deviceRegistry.updateLastSeenDeferred(socket.device.deviceId)
    }
    this.onClose(socket, hasOtherConnections)
  }
}
