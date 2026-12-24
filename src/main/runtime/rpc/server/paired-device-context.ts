import type { RpcDispatchStreamingOptions } from '../dispatch/dispatcher-stream-options'
export type PairedDeviceContext = Pick<
  RpcDispatchStreamingOptions,
  | 'updateClientCapabilities'
  | 'deviceSelf'
  | 'renewPhonePass'
  | 'mobileRelayHosts'
  | 'peerDesktops'
  | 'delegatedMobileDevices'
  | 'delegatedPhoneServerOffers'
  | 'pairedDesktopMobileOffers'
  | 'pairingDirectEndpoints'
>
