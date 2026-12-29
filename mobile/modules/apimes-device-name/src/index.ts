import { requireOptionalNativeModule } from 'expo-modules-core'

type ApimesDeviceNameModule = {
  names(): string[]
}

/** The name in Android's settings, then the name the phone is sold under; '' where unknown. None off
 *  Android and in a binary built before the module existed. */
export function androidDeviceNames(): string[] {
  try {
    return requireOptionalNativeModule<ApimesDeviceNameModule>('ApimesDeviceName')?.names() ?? []
  } catch {
    return []
  }
}
