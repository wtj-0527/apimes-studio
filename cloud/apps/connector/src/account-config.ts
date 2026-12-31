import { CONNECTOR_WAKE_PATH } from '@apimes-cloud/connector-contract'
import { z } from 'zod'
import type { AccountFeatures } from './account-routes.js'
import type { TelegramConfig } from './telegram.js'

const flag = z.enum(['0', '1']).default('0')

/** Sharing, phone sign-in and the wake socket; all off without the key both services share. */
export function accountFeatures(env = process.env): AccountFeatures | undefined {
  const key = env.APIMES_STUDIO_INTROSPECT_KEY?.trim()
  if (!key) {
    return
  }
  const read = z
    .object({
      APIMES_STUDIO_INTROSPECT_URL: z
        .string()
        .regex(/^http:\/\/(127\.0\.0\.1|\[::1\])(:\d+)?\/internal\/v1\/studio-cloud\/introspect$/),
      CONNECTOR_PUBLIC_ORIGIN: z.string().regex(/^https:\/\/[^/]+$|^http:\/\/127\.0\.0\.1:\d+$/),
      CONNECTOR_SHARES_ENABLED: flag,
      CONNECTOR_SHARES_MAX_PER_BOT: z.coerce.number().int().min(1).max(50).default(5),
      CONNECTOR_COMPUTERS_ENABLED: flag,
      CONNECTOR_DESKTOP_OPENS_ENABLED: flag,
      CONNECTOR_WAKE_ENABLED: flag
    })
    .parse(env)
  // Without the wake socket a computer would hear of a removed phone minutes late.
  if (read.CONNECTOR_COMPUTERS_ENABLED === '1' && read.CONNECTOR_WAKE_ENABLED !== '1') {
    throw new Error('CONNECTOR_COMPUTERS_ENABLED=1 needs CONNECTOR_WAKE_ENABLED=1')
  }
  return {
    introspection: { url: read.APIMES_STUDIO_INTROSPECT_URL, key },
    computers: read.CONNECTOR_COMPUTERS_ENABLED === '1',
    desktopOpens: read.CONNECTOR_DESKTOP_OPENS_ENABLED === '1',
    ...(read.CONNECTOR_SHARES_ENABLED === '1'
      ? { sharing: { maxPerBot: read.CONNECTOR_SHARES_MAX_PER_BOT } }
      : {}),
    ...(read.CONNECTOR_WAKE_ENABLED === '1'
      ? {
          wakeUrl: read.CONNECTOR_PUBLIC_ORIGIN.replace(/^http/, 'ws') + CONNECTOR_WAKE_PATH
        }
      : {})
  }
}

export function telegramConfig(env = process.env): TelegramConfig | undefined {
  if (env.CONNECTOR_TELEGRAM_ENABLED !== '1') {
    return
  }
  const read = z
    .object({
      TELEGRAM_MANAGER_BOT: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{3,31}$/),
      TELEGRAM_MANAGER_TOKEN: z.string().regex(/^\d{5,15}:[A-Za-z0-9_-]{30,80}$/),
      TELEGRAM_WEBHOOK_SECRET: z.string().regex(/^[A-Za-z0-9_-]{32,256}$/),
      CONNECTOR_TELEGRAM_KEY: z.string().regex(/^[0-9a-f]{64}$/i)
    })
    .safeParse(env)
  // Named, never shown: zod's own message could quote the value.
  if (!read.success) {
    throw new Error(`invalid ${read.error.issues.map(({ path }) => path.join('.')).join(', ')}`)
  }
  return {
    managerBot: read.data.TELEGRAM_MANAGER_BOT,
    managerToken: read.data.TELEGRAM_MANAGER_TOKEN,
    secret: read.data.TELEGRAM_WEBHOOK_SECRET,
    key: Buffer.from(read.data.CONNECTOR_TELEGRAM_KEY, 'hex')
  }
}
