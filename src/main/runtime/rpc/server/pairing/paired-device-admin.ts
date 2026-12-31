import type { AddedReplyField } from '#shared/rpc-contract/added-reply-field'
import type {
  PairingListDevicesResult,
  PairingRevokeDeviceResult
} from '#shared/remote-runtime/pairing/pairing-device-admin-contract'
import type { AccountPhoneSessions } from './account-phone-sessions'
import { isPairedMobileDevice, isSupersededMobileTokenRow, type DeviceEntry } from './device-entry'
import type { HostPairingIdentity } from './host-pairing-identity'

/** The owner's list of paired devices, and unpairing one from it. */
export class PairedDeviceAdmin {
  constructor(
    private readonly host: {
      identity: Pick<HostPairingIdentity, 'deviceRegistry'>
      accountPhones: Pick<AccountPhoneSessions, 'remove'>
      removeDevices: (devices: readonly DeviceEntry[]) => boolean
    }
  ) {}

  list(): PairingListDevicesResult {
    const devices = this.readSaved()
    return {
      devices: devices
        // Like Settings, include unused runtime links because their bearers already grant access.
        .filter(
          (device) =>
            (device.scope === 'runtime' && device.parentDeviceId === undefined) ||
            (isPairedMobileDevice(device) && !isSupersededMobileTokenRow(device, devices))
        )
        .sort((a, b) => b.pairedAt - a.pairedAt)
        .map(({ deviceId, name, scope, pairedAt, lastSeenAt, accountPhone }) => ({
          deviceId,
          name,
          scope,
          pairedAt,
          lastSeenAt: lastSeenAt > 0 ? lastSeenAt : null,
          ...(accountPhone
            ? ({ signedIn: true } satisfies AddedReplyField<
                PairingListDevicesResult['devices'][number],
                'signedIn'
              >)
            : {})
        }))
    }
  }

  async revoke(deviceId: string): Promise<PairingRevokeDeviceResult> {
    const device = this.readSaved().find((d) => d.deviceId === deviceId)
    if (!device) {
      return { status: 'not_found' }
    }
    const { revoked, ...unsaved } = await this.remove(device)
    return { status: revoked ? 'revoked' : 'cleanup_failed', ...unsaved }
  }

  readSaved(): readonly DeviceEntry[] {
    const registry = this.host.identity.deviceRegistry
    if (!registry?.isReadable()) {
      throw new Error('The server could not read its saved pairings.')
    }
    return registry.listDevices({ fresh: true })
  }

  async revokePhone(deviceId: string): Promise<{ revoked: boolean; unsaved?: true }> {
    const device = this.host.identity.deviceRegistry?.getDevice(deviceId)
    if (device?.scope !== 'mobile') {
      return { revoked: false }
    }
    return this.remove(device)
  }

  private async remove(device: DeviceEntry): Promise<{ revoked: boolean; unsaved?: true }> {
    const { revoked, saved } = this.host.accountPhones.remove(device)
    return { revoked, ...((await saved) === false ? { unsaved: true } : {}) }
  }

  revokeComputer(deviceId: string): boolean {
    const device = this.host.identity.deviceRegistry?.getDevice(deviceId)
    return device?.scope === 'runtime' && this.host.removeDevices([device])
  }
}
