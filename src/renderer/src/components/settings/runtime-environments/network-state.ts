import type { DesktopRoute } from '../../../../../shared/apimes/desktop-remote'
type NetworkDevice = { connecting?: boolean; environmentId?: string; route?: DesktopRoute }
export function outgoingComputers<T extends NetworkDevice>(devices: readonly T[]) {
  return devices.filter((device): device is T & { environmentId: string } => !!device.environmentId)
}
export function canMeasure(device: NetworkDevice) {
  return Boolean(!device.connecting && device.environmentId && device.route)
}
