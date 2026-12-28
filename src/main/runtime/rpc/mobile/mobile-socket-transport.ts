import type { DeviceEntry } from '../server/pairing/device-entry'
import type { DeviceRegistry } from '../server/pairing/device-registry'
import type { BotShareDeviceStore, BotShareGrant } from '../server/pairing/bot-share-device-store'
import type { E2EEKeypair } from '../server/pairing/e2ee-keypair'
import type { ShareDirectPermits } from '../../../bots/team-share/share-direct-permits'
import type { RpcBinarySender } from '../transports/rpc-binary-sender'
// What carries a device's socket, and what the wiring keeps of one that signed in.
import type { SessionSocket } from './peer-session'
import type { RuntimeCapability } from '../../../../shared/remote-runtime/protocol/protocol-version'
import type { RuntimeClientCapabilities } from '../callers/runtime-client-capabilities'
import type { E2EEAuthenticatedDevice } from '../server/mobile-e2ee-authenticated-device'
import type { DirectSocketSource } from '../transports/websocket/ws-transport'

export type MobileSocketPayload = string | Uint8Array<ArrayBufferLike>

/** The link a lane is on: whose share it signed in as, and which others are on its lanes. */
export type LaneCarrier = {
  deviceId: string
  share: BotShareGrant
  hasSignedIn: (deviceId: string) => boolean
}

export type MobileSocketTransportMetadata =
  | (DirectSocketSource & {
      peerDeviceId?: string
      /** Set for a share's direct route: once signed in it only carries that share's own connection. */
      carry?: CarrySocket
    })
  | {
      transport: 'relay'
      relayHostId: string
      relayDeviceId: string
      basisConnId: string
      credentialKind: 'invite' | 'resume'
      /** Set for a lane of another share's link (relay-link-lanes.ts). */
      carrier?: LaneCarrier
    }

export type SocketCarriage = {
  text: (value: string, reply: (value: string) => void) => void
  close: () => void
}
export type CarrySocket = (socket: AuthenticatedMobileSocket) => SocketCarriage

export type MobileSocketTransport = {
  onMessage(
    handler: (
      message: MobileSocketPayload,
      reply: (response: string) => void,
      ws: SessionSocket
    ) => void
  ): void
  onConnectionClose(
    handler: (clientId: string | null, ws: SessionSocket, hasOtherConnections: boolean) => void
  ): void
  setClientId(ws: SessionSocket, clientId: string): void
  terminateClientConnections(clientId: string): number
}

export type AuthenticatedMobileSocket = {
  confirmRelayInstall?: () => void
  ws: SessionSocket
  connectionId: string
  device: E2EEAuthenticatedDevice
  // Why: a device-key registration proves possession over this exact connection.
  transcriptHashB64: string | null
  clientCapabilities: readonly RuntimeCapability[]
  capabilitySource?: RuntimeClientCapabilities
  transport: MobileSocketTransportMetadata
}

export type MobileSocketWiringOptions = {
  deviceRegistry: DeviceRegistry
  // Teammates' one-bot devices; absent, none sign in.
  botShareDevices?: BotShareDeviceStore
  e2eeKeypair: E2EEKeypair
  /** Whether a teammate's link may carry their other shares, read at each lane; absent, none may. */
  takesLanes?: () => boolean
  /** Absent, teammates' connections stay on the relay. */
  shareDirect?: Pick<ShareDirectPermits, 'permitted' | 'follow'>
  onText: (
    socket: AuthenticatedMobileSocket,
    plaintext: string,
    reply: (response: string, method?: string) => void,
    sendBinary: RpcBinarySender
  ) => void
  onBinary: (socket: AuthenticatedMobileSocket, bytes: Uint8Array<ArrayBufferLike>) => void
  onClose: (socket: AuthenticatedMobileSocket | null, hasOtherConnections: boolean) => void
  onReady?: (socket: AuthenticatedMobileSocket) => void
  onPaired?: (socket: AuthenticatedMobileSocket, firstPairedDevice: DeviceEntry) => void
  // Why: stale keys and missing registry entries both fail before RPC can explain the re-pair action.
  onUnpairedDeviceAuthFailure?: (metadata: MobileSocketTransportMetadata) => void
}
