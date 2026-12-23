import { DeviceRegistrySightings } from './device-registry-sightings'
import type { DeviceEntry } from './device-entry'
export class DesktopRegistry extends DeviceRegistrySightings {
  protected desktop?: { entry: DeviceEntry; live: () => boolean }

  bindDesktop(entry: DeviceEntry, live: () => boolean, signal: AbortSignal): void {
    const binding = { entry, live }
    this.desktop = binding
    signal.addEventListener(
      'abort',
      () => {
        if (this.desktop === binding) {
          this.desktop = undefined
        }
      },
      { once: true }
    )
  }

  override getDevice(id: string): DeviceEntry | null {
    const d = this.desktop
    return d?.entry.deviceId === id && d.live() ? d.entry : super.getDevice(id)
  }
}
