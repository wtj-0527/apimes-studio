import type { DeviceEntry } from './device-entry'
export function deviceChildren(allDevices: readonly DeviceEntry[]) {
  const childrenByDeviceId = new Map<string, DeviceEntry[]>()
  for (const device of allDevices) {
    for (const parent of [device.parentDeviceId, device.forkedFrom, device.createdByDeviceId]) {
      if (parent !== undefined) {
        const children = childrenByDeviceId.get(parent)
        if (children) {
          children.push(device)
        } else {
          childrenByDeviceId.set(parent, [device])
        }
      }
    }
  }
  return childrenByDeviceId
}
