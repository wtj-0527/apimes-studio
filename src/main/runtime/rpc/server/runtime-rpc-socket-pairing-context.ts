import type {
  DeviceCredentialInstalled,
  PairingGetEndpointsParams,
  PairingGetEndpointsResult,
  PairingProvisionRelayParams
} from '../../../../shared/remote-runtime/relay/mobile-relay-credential-contract'
import type { AuthenticatedMobileSocket } from '../mobile/mobile-socket-wiring'
import type { MobileRelayPairingProvider } from './runtime-rpc-pairing-types'

export type PairingRpcContext = {
  relayInvite?: boolean
  getEndpoints(params: PairingGetEndpointsParams): Promise<PairingGetEndpointsResult>
  provisionRelay(params: PairingProvisionRelayParams): Promise<DeviceCredentialInstalled>
}

/** Relay pairing calls answer only for the socket that asked, so a phone can confirm only its own credential. */
export function socketPairingRpcContext(
  provider: MobileRelayPairingProvider | null,
  socket: AuthenticatedMobileSocket | undefined
): PairingRpcContext | undefined {
  if (!provider || !socket) {
    return undefined
  }
  const context = () => ({
    deviceId: socket.device.deviceId,
    connectionId: socket.connectionId,
    transport: socket.transport
  })
  return {
    relayInvite:
      socket.transport.transport === 'relay' && socket.transport.credentialKind === 'invite',
    getEndpoints: (params) => provider.getEndpoints(context(), params),
    provisionRelay: async (params) => {
      const installed = await provider.provisionRelay(context(), params)
      socket.confirmRelayInstall?.()
      return installed
    }
  }
}
