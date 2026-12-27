import { z } from 'zod'

export const ACCOUNT_DEVICE_LIMITS = {
  // Phones one account may connect at once until APIMes names its own limit.
  APIMES_STUDIO_RELAY_MAX_PAIRED_PHONES_PER_ACCOUNT: z.coerce
    .number()
    .int()
    .min(1)
    .max(100)
    .default(3),
  // Teammates' devices reaching a shared bot, counted apart from the paired phones.
  APIMES_STUDIO_RELAY_MAX_SHARE_DEVICES_PER_ACCOUNT: z.coerce
    .number()
    .int()
    .min(1)
    .max(500)
    .default(50)
}
