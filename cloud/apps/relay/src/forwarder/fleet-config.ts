import { isIP } from 'node:net'
import { z } from 'zod'

export const nodeId = z
  .string()
  .regex(/^[a-z][a-z0-9]{0,30}$/)
  .refine((id) => !['us', 'primary', 'both', 'none', 'constructor'].includes(id))
const specification = z.strictObject({
  id: nodeId,
  name: z.string().trim().min(1).max(80),
  url: z.string(),
  enabled: z.boolean(),
  capacity: z.number().int().positive().max(10000),
  limit_bytes: z.number().int().positive().max(1e15),
  max_mbps: z.number().positive().max(100000)
})
export function readFleet(env: NodeJS.ProcessEnv, now: number) {
  const rows = z
    .array(specification)
    .min(env.APIMES_STUDIO_RELAY_REGISTRY_ROOT && env.APIMES_STUDIO_RELAY_REGISTRY_DOMAIN ? 0 : 1)
    .parse(JSON.parse(env.APIMES_STUDIO_RELAY_NODES ?? '[]'))
  const ids = new Set<string>()
  const origins = new Set<string>()
  const secrets = new Set<string>()
  return rows.map((row) => {
    const prefix = `APIMES_STUDIO_RELAY_${row.id.toUpperCase()}_`
    const address = new URL(row.url)
    if (
      address.origin !== row.url ||
      address.protocol !== 'https:' ||
      !address.hostname.includes('.') ||
      isIP(address.hostname) ||
      address.port !== '' ||
      ids.has(row.id) ||
      origins.has(row.url)
    ) {
      throw new Error('invalid or duplicate relay node')
    }
    ids.add(row.id)
    origins.add(row.url)
    const key = env[`${prefix}KEY`]
    const batch = env[`${prefix}BATCH_SECRET`]
    const old = env[`${prefix}PREVIOUS_KEY`]
    const until = Date.parse(env[`${prefix}PREVIOUS_KEY_UNTIL`] ?? '')
    if (
      !key ||
      !batch ||
      key.length < 32 ||
      batch.length < 16 ||
      /\s/.test(key + batch + (old ?? '')) ||
      (old && (old.length < 32 || !Number.isFinite(until) || until > now + 7 * 86400000))
    ) {
      throw new Error('invalid node credentials')
    }
    for (const secret of [key, batch, old]) {
      if (!secret) {
        continue
      }
      if (secrets.has(secret)) {
        throw new Error('duplicate node credentials')
      }
      secrets.add(secret)
    }
    return { ...row, key, batch, previous: old && until > now ? { key: old, until } : undefined }
  })
}
export type FleetNode = ReturnType<typeof readFleet>[number] & {
  generation?: string
  frozen?: boolean
  maintenance?: boolean
  evidence?: unknown
  observed?: number
  inFlight?: number
}
