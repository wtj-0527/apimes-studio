import { z } from 'zod'

export const ACCOUNT_DEVICE_LIMITS = {
  // Phones one account may connect at once until APIMes names its own limit.
  APIMES_STUDIO_RELAY_MAX_PAIRED_PHONES_PER_ACCOUNT: z.coerce
    .number()
    .int()
    .min(1)
    .max(100)
    .default(3),
  APIMES_STUDIO_RELAY_SHARE_DEVICES_ENABLED: z.enum(['true', 'false']).default('false'),
  // Teammates' devices reaching a shared bot, counted apart from the paired phones; 0 is off too.
  APIMES_STUDIO_RELAY_MAX_SHARE_DEVICES_PER_ACCOUNT: z.coerce
    .number()
    .int()
    .min(0)
    .max(500)
    .default(50)
}

/** 0 while share devices are off. */
export function maxShareDevices(env: {
  APIMES_STUDIO_RELAY_SHARE_DEVICES_ENABLED: 'true' | 'false'
  APIMES_STUDIO_RELAY_MAX_SHARE_DEVICES_PER_ACCOUNT: number
}): number {
  return env.APIMES_STUDIO_RELAY_SHARE_DEVICES_ENABLED === 'true'
    ? env.APIMES_STUDIO_RELAY_MAX_SHARE_DEVICES_PER_ACCOUNT
    : 0
}
