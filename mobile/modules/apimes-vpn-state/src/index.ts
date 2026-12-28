import { requireOptionalNativeModule } from 'expo-modules-core'

type ApimesVpnStateModule = {
  isVpnOn(): boolean
}

const ApimesVpnState = requireOptionalNativeModule<ApimesVpnStateModule>('ApimesVpnState')

/** Whether a VPN is on; true as well where the system can't be asked. */
export const isVpnOn = (): boolean => ApimesVpnState?.isVpnOn() ?? true
