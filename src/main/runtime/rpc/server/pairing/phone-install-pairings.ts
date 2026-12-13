import type { DeviceEntry } from './device-entry'

// APIMes fork layer: a phone app install (DeviceEntry.phoneInstallId) re-pairing this desktop — after a
// pairing it gave up on, a reinstall that kept its id, or a new QR scan — leaves its earlier rows in
// 设置 → 移动端 and holding a Relay credential. Once the new pairing registers its device key, the
// earlier persistent rows of the same install are revoked. Revoking a key row also cleans up its
// hidden token anchor (and that anchor's Relay binding) when no other key row still uses it.

/** The install's other persistent mobile rows on this desktop; relayed phones are not ours to retire. */
export function earlierPairingsOfPhone(
  devices: readonly DeviceEntry[],
  current: DeviceEntry
): DeviceEntry[] {
  const installId = current.phoneInstallId
  if (current.scope !== 'mobile' || !installId) {
    return []
  }
  return devices.filter(
    (device) =>
      device.deviceId !== current.deviceId &&
      device.scope === 'mobile' &&
      device.phoneInstallId === installId &&
      device.parentDeviceId === undefined &&
      device.ephemeral !== true
  )
}
