// APIMes fork layer: why the relay refused a teammate's device declared for a shared bot
// (cloud/apps/relay credentials/credential-store.ts).
export const RELAY_SHARE_DEVICE_CODES = {
  alreadyPaired: 'device_already_paired',
  limit: 'share_device_limit',
  unavailable: 'share_devices_unavailable',
  tooOften: 'rate_limit_exceeded'
} as const
