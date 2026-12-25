import type { DesktopRoute } from '../../../../../shared/apimes/desktop-remote'
type NetworkDevice = { connecting?: boolean; environmentId?: string; route?: DesktopRoute }
export function outgoingComputers<T extends NetworkDevice>(devices: readonly T[]) {
  return devices.filter((device): device is T & { environmentId: string } => !!device.environmentId)
}
export function canMeasure(device: NetworkDevice) {
  return Boolean(!device.connecting && device.environmentId && device.route)
}
export class NetworkGesture {
  private last = 0
  private count = 0
  tap(now: number) {
    this.count = now - this.last <= 600 ? this.count + 1 : 1
    this.last = now
    if (this.count < 5) {
      return false
    }
    this.count = 0
    return true
  }
}
