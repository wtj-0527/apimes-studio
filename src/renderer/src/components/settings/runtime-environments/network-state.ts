import type { DesktopRoute } from '../../../../../shared/apimes/desktop-remote'
type NetworkDevice = { id: string; environmentId?: string; route?: DesktopRoute }
export function canMeasure(device: NetworkDevice) {
  return Boolean(device.environmentId && device.route)
}
export class NetworkGesture {
  private last = 0
  private count = 0
  private id = ''
  tap(device: NetworkDevice, now: number) {
    if (!canMeasure(device)) {
      this.reset()
      return false
    }
    const { id } = device
    this.count = id === this.id && now - this.last <= 600 ? this.count + 1 : 1
    this.last = now
    this.id = id
    return this.count === 5
  }
  reset() {
    this.count = 0
    this.id = ''
  }
}
