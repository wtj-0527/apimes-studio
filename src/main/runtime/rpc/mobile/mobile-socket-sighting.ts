import type { DeviceEntry } from '../server/pairing/device-entry'
import type { DeviceRegistry } from '../server/pairing/device-registry'
import type { AuthenticatedMobileSocket } from './mobile-socket-wiring'

export function recordMobileSighting(
  socket: AuthenticatedMobileSocket,
  registry: DeviceRegistry,
  onPaired?: (socket: AuthenticatedMobileSocket, device: DeviceEntry) => void
): void {
  const { device, transport } = socket
  if (device.botShare) {
    return
  }
  const record = () => {
    const first = registry.updateLastSeenDeferred(
      device.deviceId,
      transport.transport === 'direct' ? transport.sourceClass : undefined,
      socket.transcriptHashB64 ? 'v2' : 'legacy'
    )
    if (device.deviceToken === undefined) {
      registry.retireForkedTicket(device.deviceId)
    }
    if (first) {
      onPaired?.(socket, first)
    }
  }
  // An invite only reserves the code. The phone has journaled its resume token by install.
  if (
    transport.transport === 'relay' &&
    transport.credentialKind === 'invite' &&
    device.scope === 'mobile' &&
    device.deviceToken !== undefined
  ) {
    socket.confirmRelayInstall = record
  } else {
    record()
  }
}
