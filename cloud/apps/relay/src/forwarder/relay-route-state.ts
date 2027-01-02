import { randomUUID } from 'node:crypto'
import { setImmediate } from 'node:timers/promises'
import { mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { ForwarderBatchSchema, ForwarderUsageSchema } from './forwarder-protocol.js'
import { UsageReviewSchema } from './usage-review.js'

export const RelayRouteSettingsSchema = z.object({
  revision: z.number().int().nonnegative(),
  policyRevision:z.number().int().nonnegative().optional(),
  draining:z.boolean().optional(),
  mode: z.enum(['us', 'accounts', 'all']),
  accounts: z.array(z.string().min(1).max(128)).max(5_000),
  limitBytes: z.number().nonnegative(),
  /** The day of the month the forwarder's traffic starts over, in Beijing. */
  resetDay: z.number().int().min(1).max(28).default(1),
  /** An administrator stopped using the forwarder: nothing it says counts any more. */
  disabled: z.boolean().default(false),
  /** And ended the pairings it installed. */
  revokeInstalled: z.boolean().default(false),
  /** A new number starts the traffic count over, for another machine. */
  trafficEpoch: z.number().int().nonnegative().default(0)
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
    days: z.array(z.object({ day: z.number(), total: z.number() })).default([]),
    /** When the counter was last heard. */
    at: z.number().optional(),
    /** Claimed faster than the machine can count. */
    ignored: z.number().default(0),
    epoch: z.number().default(0)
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
    .optional(),
  /** Accounts whose links between computers this relay let onto the forwarder, and until when. */
  linked: z.array(z.object({ userId: z.string(), until: z.number() })).optional(),
  review: UsageReviewSchema.optional(),
  review_unreadable: z.boolean().optional(),
  revocationRevision: z.number().optional(),
  /** What ending the forwarder's pairings came to, for the settings of that revision. */
  revoked: z
    .object({ revision: z.number(), devices: z.number(), new_devices: z.number().optional(), invites: z.number() })
    .optional()
})
export type RelayRouteState = z.infer<typeof StateSchema>

const EMPTY: RelayRouteState = {
  settings: {
    revision: 0,
    mode: 'us',
    accounts: [],
    limitBytes: 0,
    resetDay: 1,
    disabled: false,
    revokeInstalled: false,
    trafficEpoch: 0
  },
  traffic: { total: 0, counter: 0, atSwitch: 0, days: [], ignored: 0, epoch: 0 },
  placed: [],
  unsettled: [],
  linked: []
}

/** Kept beside the database, not in it: an older relay ignores the file and serves everyone. */
export class RelayRouteFile {
  private readonly path: string

  constructor(private readonly dir: string) {
    this.path = join(dir, 'relay-route.json')
  }

  read(fleet = false): RelayRouteState {
    const state = this.readRoute(fleet)
    try {
      state.review = UsageReviewSchema.parse(JSON.parse(readFileSync(this.reviewPath, 'utf8')))
    } catch (error) {
      if (error instanceof SyntaxError || error instanceof z.ZodError) {
        const backup = `${this.reviewPath}.corrupt-${randomUUID()}`
        renameSync(this.reviewPath, backup)
        console.warn(JSON.stringify({ event: 'apimes_relay_usage_review_unreadable', backup }))
      } else if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error
      }
      if (state.review) {
        this.replace(this.reviewPath, state.review)
      }
    }
    try {
      state.review_unreadable = readdirSync(this.dir).some((name) => name.startsWith('relay-usage-review.json.corrupt-'))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error
      }
    }
    return state
  }

  private pending?: Promise<void>

  savePlacements(save: () => void): Promise<void> {
    this.pending ??= setImmediate().then(() => {
      this.pending = undefined
      save()
    })
    return this.pending
  }

  private get reviewPath(): string {
    return join(this.dir, 'relay-usage-review.json')
  }

  private readRoute(fleet: boolean): RelayRouteState {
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
      const raw = JSON.parse(text)
      if (fleet && Array.isArray(raw?.placed)) {
        const valid = z.object({userId:z.string().min(1).max(256).regex(/^[^\0]+$/),relayHostId:z.string().regex(/^[A-Za-z0-9_-]{16}$/)})
        const size = raw.placed.length
        raw.placed = raw.placed.filter((row:unknown) => valid.safeParse(row).success)
        if (size !== raw.placed.length) {
          console.warn(JSON.stringify({event:'apimes_relay_invalid_placement', count:size-raw.placed.length}))
        }
      }
      const state = StateSchema.parse(raw)
      if (state.traffic.counter > 0) {
        state.traffic.at ??= statSync(this.path).mtimeMs
      }
      return state
    } catch {
      // Unreadable: everyone is served here, and the next report brings the settings again.
      console.error(JSON.stringify({ event: 'apimes_relay_route_state_unreadable' }))
      return structuredClone(EMPTY)
    }
  }

  write(state: RelayRouteState): void {
    mkdirSync(this.dir, { recursive: true })
    const { review, ...route } = state
    if (review) {
      this.replace(this.reviewPath, review)
    }
    this.replace(this.path, route)
  }

  private replace(path: string, state: unknown): void {
    const next = `${path}.next`
    writeFileSync(next, JSON.stringify(state), { mode: 0o600, flush: true })
    renameSync(next, path)
  }
}
