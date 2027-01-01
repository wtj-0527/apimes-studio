import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { ForwarderBatchSchema, ForwarderUsageSchema } from './forwarder-protocol.js'

export const RelayRouteSettingsSchema = z.object({
  revision: z.number().int().nonnegative(),
  mode: z.enum(['us', 'accounts', 'all']),
  accounts: z.array(z.string().min(1).max(128)).max(5_000),
  limitBytes: z.number().nonnegative(),
  /** The day of the month the forwarder's traffic starts over, in Beijing. */
  resetDay: z.number().int().min(1).max(28).default(1)
})
export type RelayRouteSettings = z.infer<typeof RelayRouteSettingsSchema>

const StateSchema = z.object({
  settings: RelayRouteSettingsSchema,
  /** Why everyone went back by itself; holds until an administrator switches again. */
  fallback: z
    .object({ revision: z.number(), reason: z.enum(['unhealthy', 'traffic']), at: z.number() })
    .optional(),
  traffic: z.object({
    total: z.number(),
    counter: z.number(),
    atSwitch: z.number(),
    days: z.array(z.object({ day: z.number(), total: z.number() })).default([])
  }),
  /** Computers assigned to the forwarder. */
  placed: z.array(z.object({ userId: z.string(), relayHostId: z.string() })),
  /** Computers that left the forwarder and whose last usage it has not reported. */
  unsettled: z
    .array(z.object({ userId: z.string(), relayHostId: z.string(), since: z.number() }))
    .default([]),
  /** The forwarder's last report APIMes took. */
  counted: ForwarderBatchSchema.pick({ run: true, number: true })
    .extend({ rows: z.array(ForwarderUsageSchema) })
    .optional()
})
export type RelayRouteState = z.infer<typeof StateSchema>

const EMPTY: RelayRouteState = {
  settings: { revision: 0, mode: 'us', accounts: [], limitBytes: 0, resetDay: 1 },
  traffic: { total: 0, counter: 0, atSwitch: 0, days: [] },
  placed: [],
  unsettled: []
}

/** Kept beside the database, not in it: an older relay ignores the file and serves everyone. */
export class RelayRouteFile {
  private readonly path: string

  constructor(private readonly dir: string) {
    this.path = join(dir, 'relay-route.json')
  }

  read(): RelayRouteState {
    let text: string
    try {
      text = readFileSync(this.path, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return structuredClone(EMPTY)
      }
      throw error
    }
    try {
      return StateSchema.parse(JSON.parse(text))
    } catch {
      // Unreadable: everyone is served here, and the next report brings the settings again.
      console.error(JSON.stringify({ event: 'apimes_relay_route_state_unreadable' }))
      return structuredClone(EMPTY)
    }
  }

  write(state: RelayRouteState): void {
    mkdirSync(this.dir, { recursive: true })
    const next = `${this.path}.next`
    writeFileSync(next, JSON.stringify(state), { mode: 0o600 })
    renameSync(next, this.path)
  }
}
