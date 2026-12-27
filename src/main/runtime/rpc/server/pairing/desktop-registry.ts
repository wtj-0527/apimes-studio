import {
  findPrincipalDevice,
  type AuthenticatedPrincipalBinding,
  type DeviceEntry
} from './device-entry'

type DesktopBinding = {
  entry: DeviceEntry
  live: () => boolean
  mayOpen: () => boolean
  connected: (name?: string) => void
}

/** The account's other computer signed in to this host; it lives in memory, never in the devices file. */
export class DesktopRegistry {
  private binding?: DesktopBinding

  noteConnection(id: string, name?: string): void {
    const binding = this.binding
    if (binding?.entry.deviceId === id && binding.live()) {
      binding.connected(name)
    }
  }

  bind(
    entry: DeviceEntry,
    live: () => boolean,
    signal: AbortSignal,
    connected: (name?: string) => void,
    mayOpen: () => boolean = live
  ): void {
    const binding = { entry, live, connected, mayOpen }
    this.binding = binding
    signal.addEventListener(
      'abort',
      () => {
        if (this.binding === binding) {
          this.binding = undefined
        }
      },
      { once: true }
    )
  }

  getDevice(id: string): DeviceEntry | null {
    const binding = this.binding
    return binding?.entry.deviceId === id && binding.live() ? binding.entry : null
  }

  refuses(id: string): boolean {
    return this.binding?.entry.deviceId === id && !this.binding.mayOpen()
  }

  /** Undefined when the principal names another device. */
  principal(principal: AuthenticatedPrincipalBinding): DeviceEntry | null | undefined {
    const binding = this.binding
    if (binding?.entry.deviceId !== principal.deviceId) {
      return undefined
    }
    return binding.live() ? findPrincipalDevice([binding.entry], principal) : null
  }
}
