import type { RpcDispatchStreamingOptions } from '../dispatch/dispatcher-stream-options'
export type PairedDeviceContext = Pick<
  RpcDispatchStreamingOptions,
  | 'updateClientCapabilities'
  | 'deviceSelf'
  | 'mobileRelayHosts'
  | 'peerDesktops'
  | 'delegatedMobileDevices'
  | 'delegatedPhoneServerOffers'
  | 'pairedDesktopMobileOffers'
  | 'pairingDirectEndpoints'
>
