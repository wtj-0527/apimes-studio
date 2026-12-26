import { DeviceRegistrySightings } from './device-registry-sightings'
import type { DeviceEntry } from './device-entry'
export class DesktopRegistry extends DeviceRegistrySightings {
  protected desktop?: {
    entry: DeviceEntry
    live: () => boolean
    mayOpen: () => boolean
    connected: (name?: string) => void
  }

  override updateLastSeenDeferred(
    ...args: Parameters<DeviceRegistrySightings['updateLastSeenDeferred']>
  ) {
    this.noteDesktopConnection(args[0])
    return super.updateLastSeenDeferred(...args)
  }

  noteDesktopConnection(id: string, name?: string) {
    const binding = this.desktop
    if (binding?.entry.deviceId === id && binding.live()) {
      binding.connected(name)
    }
  }

  bindDesktop(
    entry: DeviceEntry,
    live: () => boolean,
    signal: AbortSignal,
    connected: (name?: string) => void,
    mayOpen: () => boolean = live
  ): void {
    const binding = { entry, live, connected, mayOpen }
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
