import { z } from 'zod'
import { ACCOUNT_DEVICE_LIMITS } from './accounts/account-device-limits.js'
import { isRelayCellConnectionHardCap, RELAY_CELL_CONNECTION_HARD_CAP, RELAY_MAX_CELL_CONNECTION_UNOBSERVED_BOUND, relayCellAdmissionBounds, type RelayCellConnectionHardCap } from '@apimes-cloud/relay-contract/admission-budgets'
import { RELAY_DEFAULT_REGION, RelayRegionSchema, type RelayRegion } from '@apimes-cloud/relay-contract/relay-regions'
import {
  RELAY_MAX_READINESS_GRACE_MS,
  RELAY_READINESS_JWKS_GRACE_MS,
  RELAY_READINESS_SQL_GRACE_MS
} from './process-lifecycle/relay-readiness.js'
import type { EdgeRelayConfig } from './edge-relay.js'

export const RELAY_MAX_CELL_CAPACITY_REQUESTS = 100_000
export const RELAY_DATABASE_POOL_MAX = 10
export const RELAY_DIRECTOR_DATABASE_POOL_MAX = 3
export const RELAY_PUBLIC_RESOLVE_CONCURRENCY = 1
export const RELAY_PUBLIC_RESOLVE_WAIT_MS = 5_000


const RelayCellConnectionHardCapSchema = z.custom<RelayCellConnectionHardCap>(
  isRelayCellConnectionHardCap
)

const EnvironmentBooleanSchema = z
  .enum(['true', 'false'])
  .default('true')
  .transform((value) => value === 'true')

const OptionalServiceAccountSchema = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z.string().email().optional()
)

// Cloud Run unset values arrive as empty strings, which coerce to 0 (fail-first readiness) instead of the grace default.
const readinessGraceSchema = (defaultMs: number) =>
  z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.coerce.number().int().min(0).max(RELAY_MAX_READINESS_GRACE_MS).default(defaultMs)
  )

export const RELAY_DEFAULT_AUTH_AUDIENCE = 'apimes-studio-relay'

const EnvSchema = z.object({
  PORT: z.coerce.number().int().positive().default(8080),
  APIMES_STUDIO_RELAY_PUBLIC_URL: z.string().url(),
  APIMES_STUDIO_RELAY_CELL_URL: z.string().url(),
  APIMES_STUDIO_RELAY_AUTH_ISSUER: z.string().url(),
  // Audience(s) the relay accepts on host-control tokens: the APIMes backend
  // signs aud "apimes-studio-relay". Comma-separated so a rename can roll out
  // without a window where the backend and the relay disagree.
  APIMES_STUDIO_RELAY_AUTH_AUDIENCE: z
    .string()
    .regex(/^[a-z0-9][a-z0-9.-]{0,63}(,[a-z0-9][a-z0-9.-]{0,63}){0,3}$/)
    .default(RELAY_DEFAULT_AUTH_AUDIENCE)
    .transform((value) => value.split(',')),
  APIMES_STUDIO_RELAY_JWKS_URL: z.string().url(),
  // APIMes Studio subscription: the relay reports its accounts to APIMes
  // every minute (desktops, phones, bytes) and closes the phones of the
  // accounts it is told to block. Both unset: no reports, no blocking.
  APIMES_STUDIO_RELAY_REPORT_URL: z.preprocess((value) => (value === '' ? undefined : value), z.string().url().optional()),
  APIMES_STUDIO_RELAY_REPORT_SECRET: z.preprocess((value) => (value === '' ? undefined : value), z.string().min(16).optional()),
  ...ACCOUNT_DEVICE_LIMITS,
  APIMES_STUDIO_RELAY_DESKTOP_ENABLED: z.enum(['true', 'false']).default('false'),
  APIMES_STUDIO_RELAY_DESKTOP_SESSION_MBPS: z.coerce.number().positive().max(3).default(3),
  APIMES_STUDIO_RELAY_DESKTOP_ACCOUNT_MBPS: z.coerce.number().positive().max(4).default(4),
  APIMES_STUDIO_RELAY_DESKTOP_NODE_MBPS: z.coerce.number().positive().max(80).default(80),
  APIMES_STUDIO_RELAY_DESKTOP_SESSIONS: z.coerce.number().int().min(1).max(32).default(32),
  APIMES_STUDIO_RELAY_ASSIGNMENT_SIGNING_KEY: z.string().min(32),
  APIMES_STUDIO_RELAY_ROLE: z.enum(['combined', 'director', 'cell']).default('combined'),
  APIMES_STUDIO_RELAY_CELL_ID: z.string().min(1).max(128).default('combined'),
  APIMES_STUDIO_RELAY_REGION: RelayRegionSchema.default(RELAY_DEFAULT_REGION),
  APIMES_STUDIO_RELAY_CELL_CAPACITY: z.coerce
    .number()
    .int()
    .positive()
    .max(RELAY_MAX_CELL_CAPACITY_REQUESTS)
    .default(900),
  APIMES_STUDIO_RELAY_CELL_CONNECTION_HARD_CAP: z.coerce
    .number()
    .int()
    .pipe(RelayCellConnectionHardCapSchema)
    .optional(),
  APIMES_STUDIO_RELAY_CELL_CONNECTION_UNOBSERVED_BOUND: z.coerce
    .number()
    .int()
    .nonnegative()
    .max(RELAY_MAX_CELL_CONNECTION_UNOBSERVED_BOUND)
    .optional(),
  APIMES_STUDIO_RELAY_CELLS_JSON: z.string().default('[]'),
  APIMES_STUDIO_RELAY_ADMIN_AUDIENCE: z.string().url(),
  APIMES_STUDIO_RELAY_DEPLOY_SERVICE_ACCOUNT: z.string().email(),
  APIMES_STUDIO_RELAY_CAPACITY_SERVICE_ACCOUNT: OptionalServiceAccountSchema,
  APIMES_STUDIO_RELAY_ASIA_PROOF_SERVICE_ACCOUNT: OptionalServiceAccountSchema,
  APIMES_STUDIO_RELAY_MONITOR_SERVICE_ACCOUNT: OptionalServiceAccountSchema,
  APIMES_STUDIO_RELAY_FENCE_SERVICE_ACCOUNT: OptionalServiceAccountSchema,
  APIMES_STUDIO_RELAY_FENCE_BROKER_SERVICE_ACCOUNT: OptionalServiceAccountSchema,
  APIMES_STUDIO_RELAY_REHOME_DIRECTOR_SERVICE_ACCOUNT: OptionalServiceAccountSchema,
  APIMES_STUDIO_RELAY_REHOME_AUDIENCE: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.string().url().optional()
  ),
  APIMES_STUDIO_RELAY_RUNTIME_SERVICE_ACCOUNT: z.string().email().optional(),
  APIMES_STUDIO_RELAY_DIRECTOR_URL: z.string().url().optional(),
  APIMES_STUDIO_RELAY_HEARTBEAT_AUDIENCE: z.string().url().optional(),
  APIMES_STUDIO_RELAY_IMAGE_DIGEST: z
    .string()
    .regex(/^sha256:[a-f0-9]{64}$/)
    .optional(),
  APIMES_STUDIO_RELAY_ADMIN_JWKS_URL: z.string().url().default('https://www.googleapis.com/oauth2/v3/certs'),
  APIMES_STUDIO_RELAY_DATABASE_POOL_MAX: z.coerce.number().int().positive().max(100).optional(),
  APIMES_STUDIO_RELAY_READINESS_JWKS_GRACE_MS: readinessGraceSchema(RELAY_READINESS_JWKS_GRACE_MS),
  APIMES_STUDIO_RELAY_READINESS_SQL_GRACE_MS: readinessGraceSchema(RELAY_READINESS_SQL_GRACE_MS),
  APIMES_STUDIO_RELAY_PUBLIC_ASSIGNMENTS_ENABLED: EnvironmentBooleanSchema,
  APIMES_STUDIO_RELAY_REGIONAL_PLACEMENT_ENABLED: EnvironmentBooleanSchema,
  APIMES_STUDIO_RELAY_REGION_CORRECTION_COHORT_PERCENT: z.coerce.number().int().min(0).max(100).default(0),
  // Step 5 on directors: `off` (default) is today's path; `dry-run` asks the picked cell to
  // check a booking without making it, and logs the answer; `on` places on switched-on cells.
  APIMES_STUDIO_RELAY_RESERVE_PLACEMENT: z.enum(['off', 'dry-run', 'on']).default('off'),
  // Step 1 C: this share of hosts (by hash) on a reserve cell outside their region is booked
  // in it on reconnect; 0 (default) is off.
  APIMES_STUDIO_RELAY_RESERVE_REHOME_PERCENT: z.coerce.number().int().min(0).max(100).default(0),
  // Step 3 shadow directory: unset or empty polls no cell; `all` or a comma list of cell ids.
  APIMES_STUDIO_RELAY_SHADOW_SEAT_FEED_CELLS: z
    .string()
    .default('')
    .transform((value) =>
      value.trim() === 'all'
        ? ('all' as const)
        : value
            .split(',')
            .map((cellId) => cellId.trim())
            .filter((cellId) => cellId.length > 0)
    ),
  APIMES_STUDIO_RELAY_PUBLIC_ASSIGNMENT_CONCURRENCY: z.coerce.number().int().positive().max(100).default(2),
  APIMES_STUDIO_RELAY_PUBLIC_STICKY_CONCURRENCY: z.coerce.number().int().positive().max(100).default(1),
  APIMES_STUDIO_RELAY_PUBLIC_STICKY_QUEUE_MAX: z.coerce.number().int().positive().max(4_096).default(64),
  APIMES_STUDIO_RELAY_PUBLIC_STICKY_WAIT_MS: z.coerce.number().int().positive().max(30_000).default(2_000),
  APIMES_STUDIO_RELAY_PUBLIC_STICKY_RETRY_AFTER_SECONDS: z.coerce
    .number()
    .int()
    .positive()
    .max(60)
    .default(2),
  // Borrowed from placement concurrency, which always keeps at least one permit.
  APIMES_STUDIO_RELAY_DRAIN_RETURN_CONCURRENCY: z.coerce.number().int().positive().max(4).default(1),
  APIMES_STUDIO_RELAY_DRAIN_RETURN_QUEUE_MAX: z.coerce.number().int().positive().max(64).default(4),
  APIMES_STUDIO_RELAY_DRAIN_RETURN_WAIT_MS: z.coerce.number().int().positive().max(10_000).default(3_000),
  // The desktop parser caps a Retry-After at 5 minutes; a larger value is truncated there.
  APIMES_STUDIO_RELAY_DRAIN_RETURN_MAX_RETRY_AFTER_SECONDS: z.coerce
    .number()
    .int()
    .min(2)
    .max(300)
    .default(300),
  APIMES_STUDIO_RELAY_PUBLIC_ASSIGNMENT_QUEUE_MAX: z.coerce
    .number()
    .int()
    .positive()
    .max(4_096)
    .default(128),
  APIMES_STUDIO_RELAY_PUBLIC_ASSIGNMENT_WAIT_MS: z.coerce
    .number()
    .int()
    .positive()
    .max(30_000)
    .default(4_000),
  APIMES_STUDIO_RELAY_PUBLIC_ASSIGNMENT_RETRY_AFTER_SECONDS: z.coerce
    .number()
    .int()
    .positive()
    .max(300)
    .default(5),
  // Relay edge (director only). Unset URL: no edge cell, no override, today's behaviour.
  APIMES_STUDIO_RELAY_EDGE_CELL_URL: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.string().url().optional()
  ),
  APIMES_STUDIO_RELAY_EDGE_ROLLOUT_PERCENT: z.coerce.number().int().min(0).max(100).default(0),
  APIMES_STUDIO_RELAY_EDGE_ALLOW_HOSTS: z.string().default(''),
  APIMES_STUDIO_RELAY_EDGE_DENY_HOSTS: z.string().default(''),
  // Comma-separated account ids (relay token `sub`); every host of these accounts joins.
  APIMES_STUDIO_RELAY_EDGE_ALLOW_USERS: z.string().default(''),
  APIMES_STUDIO_RELAY_EDGE_REGIONS: z.string().default(RELAY_DEFAULT_REGION),
  // Set: the edge keeps host data in its objects, so moves push and export it (signed with this
  // key, never the assignment lease key). Never unset while rows are on the edge.
  APIMES_STUDIO_RELAY_EDGE_ADMIN_SIGNING_KEY: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.string().min(32).optional()
  ),
  // Unset: EDGE_EXPORT_SKIP_AFTER_MS. How long the edge's export must keep failing before leaving
  // hosts are placed without it (0: on the first failure).
  APIMES_STUDIO_RELAY_EDGE_EXPORT_SKIP_AFTER_MS: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.coerce.number().int().min(0).optional()
  ),
  DATABASE_URL: z.string().optional(),
  APIMES_STUDIO_RELAY_DATA_DIR: z.string().default('./data/relay')
})

const RelayCellConfigSchema = z
  .object({
    id: z.string().min(1).max(128),
    url: z.string().url(),
    capacityRequests: z.number().int().positive().max(RELAY_MAX_CELL_CAPACITY_REQUESTS),
    region: RelayRegionSchema.default(RELAY_DEFAULT_REGION),
    initiallyEnabled: z.boolean().optional(),
    connectionHardCap: RelayCellConnectionHardCapSchema.optional(),
    connectionUnobservedBound: z
      .number()
      .int()
      .nonnegative()
      .max(RELAY_MAX_CELL_CONNECTION_UNOBSERVED_BOUND)
      .optional()
  })
  .strict()
  .superRefine((value, context) => {
    if (
      (value.connectionHardCap === undefined) !==
      (value.connectionUnobservedBound === undefined)
    ) {
      context.addIssue({
        code: 'custom',
        message: 'connection hard cap and unobserved bound must be configured together'
      })
    } else if (
      value.connectionHardCap !== undefined &&
      value.connectionUnobservedBound! >
        relayCellAdmissionBounds(value.connectionHardCap).maxUnobservedBound
    ) {
      context.addIssue({
        code: 'custom',
        path: ['connectionUnobservedBound'],
        message: 'connection unobserved bound must leave ordinary admission capacity'
      })
    }
  })

export type RelayCellConfig = Omit<z.infer<typeof RelayCellConfigSchema>, 'region'> & {
  region?: RelayRegion
}

export type RelayConfig = {
  port: number
  publicUrl: string
  cellUrl: string
  authIssuer: string
  authAudience: string[]
  jwksUrl: string
  // Account report to APIMes (see APIMES_STUDIO_RELAY_REPORT_URL); undefined = off.
  accountReport?: { url: string; secret: string }
  maxPairedPhonesPerAccount?: number
  maxShareDevicesPerAccount?: number
  desktop?: { sessionMbps: number; accountMbps: number; nodeMbps: number; sessions: number }
  assignmentSigningKey: Uint8Array
  role: 'combined' | 'director' | 'cell'
  cellId: string
  region?: RelayRegion
  cells: RelayCellConfig[]
  adminAudience: string
  deployServiceAccount: string
  capacityServiceAccount?: string
  asiaProofServiceAccount?: string
  monitorServiceAccount?: string
  fenceServiceAccount?: string
  fenceBrokerServiceAccount?: string
  rehomeDirectorServiceAccount?: string
  rehomeAudience?: string
  shadowSeatFeedCells?: 'all' | string[]
  reservePlacement?: 'off' | 'dry-run' | 'on'
  reserveRehomePercent?: number
  runtimeServiceAccount: string
  directorUrl?: string
  heartbeatAudience?: string
  imageDigest?: string
  connectionHardCap?: RelayCellConnectionHardCap
  connectionUnobservedBound?: number
  adminJwksUrl: string
  databasePoolMax: number
  readinessJwksGraceMs?: number
  readinessSqlGraceMs?: number
  publicAssignmentsEnabled: boolean
  regionalPlacementEnabled?: boolean
  regionCorrectionCohortPercent?: number
  publicAssignmentConcurrency: number
  publicAssignmentQueueMax: number
  publicAssignmentWaitMs: number
  publicResolveConcurrency: number
  publicResolveWaitMs: number
  publicAssignmentRetryAfterSeconds: number
  publicStickyConcurrency?: number
  publicStickyQueueMax?: number
  publicStickyWaitMs?: number
  publicStickyRetryAfterSeconds?: number
  drainReturnConcurrency?: number
  drainReturnQueueMax?: number
  drainReturnWaitMs?: number
  drainReturnMaxRetryAfterSeconds?: number
  databaseUrl?: string
  dataDir: string
  edge?: EdgeRelayConfig
}

function canonicalOrigin(value: string, name: string): string {
  const url = new URL(value)
  if (url.origin !== value || url.pathname !== '/') throw new Error(`${name} must be an origin`)
  const loopback = ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname)
  if (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) {
    throw new Error(`${name} must use HTTPS outside loopback development`)
  }
  return value
}

export function loadRelayConfig(env: NodeJS.ProcessEnv = process.env): RelayConfig {
  const parsed = EnvSchema.parse(env)
  const adminServiceAccounts = [
    parsed.APIMES_STUDIO_RELAY_DEPLOY_SERVICE_ACCOUNT,
    parsed.APIMES_STUDIO_RELAY_CAPACITY_SERVICE_ACCOUNT,
    parsed.APIMES_STUDIO_RELAY_ASIA_PROOF_SERVICE_ACCOUNT,
    parsed.APIMES_STUDIO_RELAY_MONITOR_SERVICE_ACCOUNT,
    parsed.APIMES_STUDIO_RELAY_FENCE_SERVICE_ACCOUNT,
    parsed.APIMES_STUDIO_RELAY_FENCE_BROKER_SERVICE_ACCOUNT,
    parsed.APIMES_STUDIO_RELAY_REHOME_DIRECTOR_SERVICE_ACCOUNT
  ].filter((value): value is string => value !== undefined)
  if (new Set(adminServiceAccounts).size !== adminServiceAccounts.length) {
    throw new Error('relay admin service accounts must be distinct')
  }
  if (
    (parsed.APIMES_STUDIO_RELAY_REHOME_DIRECTOR_SERVICE_ACCOUNT === undefined) !==
    (parsed.APIMES_STUDIO_RELAY_REHOME_AUDIENCE === undefined)
  ) {
    throw new Error('relay rehome identity and audience must be configured together')
  }
  if (
    parsed.APIMES_STUDIO_RELAY_REHOME_DIRECTOR_SERVICE_ACCOUNT &&
    parsed.APIMES_STUDIO_RELAY_REHOME_DIRECTOR_SERVICE_ACCOUNT ===
      (parsed.APIMES_STUDIO_RELAY_RUNTIME_SERVICE_ACCOUNT ?? parsed.APIMES_STUDIO_RELAY_DEPLOY_SERVICE_ACCOUNT)
  ) {
    throw new Error('relay rehome director identity must differ from the cell runtime identity')
  }
  if (
    parsed.APIMES_STUDIO_RELAY_REHOME_AUDIENCE &&
    new URL(parsed.APIMES_STUDIO_RELAY_REHOME_AUDIENCE).pathname !== '/v1/admin/host-drain'
  ) {
    throw new Error('relay rehome audience must target the host drain route')
  }
  const directorUrl = parsed.APIMES_STUDIO_RELAY_DIRECTOR_URL
    ? canonicalOrigin(parsed.APIMES_STUDIO_RELAY_DIRECTOR_URL, 'APIMES_STUDIO_RELAY_DIRECTOR_URL')
    : undefined
  const publicUrl = canonicalOrigin(parsed.APIMES_STUDIO_RELAY_PUBLIC_URL, 'APIMES_STUDIO_RELAY_PUBLIC_URL')
  const configuredCells = z
    .array(RelayCellConfigSchema)
    .max(128)
    .parse(JSON.parse(parsed.APIMES_STUDIO_RELAY_CELLS_JSON) as unknown)
    .map((cell) => ({ ...cell, url: canonicalOrigin(cell.url, `cell ${cell.id}`) }))
  const ownCell = {
    id: parsed.APIMES_STUDIO_RELAY_CELL_ID,
    region: parsed.APIMES_STUDIO_RELAY_REGION,
    url: canonicalOrigin(parsed.APIMES_STUDIO_RELAY_CELL_URL, 'APIMES_STUDIO_RELAY_CELL_URL'),
    capacityRequests: parsed.APIMES_STUDIO_RELAY_CELL_CAPACITY,
    connectionHardCap: parsed.APIMES_STUDIO_RELAY_CELL_CONNECTION_HARD_CAP,
    connectionUnobservedBound: parsed.APIMES_STUDIO_RELAY_CELL_CONNECTION_UNOBSERVED_BOUND,
    initiallyEnabled: true
  }
  if (
    (ownCell.connectionHardCap === undefined) !==
    (ownCell.connectionUnobservedBound === undefined)
  ) {
    throw new Error('connection hard cap and unobserved bound must be configured together')
  }
  if (
    ownCell.connectionHardCap !== undefined &&
    ownCell.connectionUnobservedBound! >
      relayCellAdmissionBounds(ownCell.connectionHardCap).maxUnobservedBound
  ) {
    throw new Error('connection unobserved bound must leave ordinary admission capacity')
  }
  const cells = parsed.APIMES_STUDIO_RELAY_ROLE === 'director' ? configuredCells : [ownCell]
  if (cells.length === 0) throw new Error('director requires at least one configured cell')
  if (new Set(cells.map(({ id }) => id)).size !== cells.length) {
    throw new Error('relay cell ids must be unique')
  }
  const databasePoolMax =
    parsed.APIMES_STUDIO_RELAY_DATABASE_POOL_MAX ??
    (parsed.APIMES_STUDIO_RELAY_ROLE === 'director'
      ? RELAY_DIRECTOR_DATABASE_POOL_MAX
      : RELAY_DATABASE_POOL_MAX)
  if (
    parsed.APIMES_STUDIO_RELAY_ROLE !== 'cell' &&
    parsed.APIMES_STUDIO_RELAY_PUBLIC_ASSIGNMENT_CONCURRENCY >= databasePoolMax
  ) {
    throw new Error('public relay admission must leave database pool headroom')
  }
  if (
    parsed.APIMES_STUDIO_RELAY_ROLE !== 'cell' &&
    parsed.APIMES_STUDIO_RELAY_PUBLIC_ASSIGNMENT_CONCURRENCY + parsed.APIMES_STUDIO_RELAY_PUBLIC_STICKY_CONCURRENCY >
      databasePoolMax
  ) {
    throw new Error('sticky and placement admission together must fit the database pool')
  }
  const edge = parseEdgeConfig(parsed, publicUrl)
  if (edge && cells.some((cell) => cell.id === 'edge' || cell.url === edge.cellUrl)) {
    throw new Error('the relay edge cell id and URL must not be a configured cell')
  }
  return {
    port: parsed.PORT,
    publicUrl,
    cellUrl: ownCell.url,
    authIssuer: canonicalOrigin(parsed.APIMES_STUDIO_RELAY_AUTH_ISSUER, 'APIMES_STUDIO_RELAY_AUTH_ISSUER'),
    authAudience: parsed.APIMES_STUDIO_RELAY_AUTH_AUDIENCE,
    jwksUrl: parsed.APIMES_STUDIO_RELAY_JWKS_URL,
    ...(parsed.APIMES_STUDIO_RELAY_REPORT_URL && parsed.APIMES_STUDIO_RELAY_REPORT_SECRET
      ? { accountReport: { url: parsed.APIMES_STUDIO_RELAY_REPORT_URL, secret: parsed.APIMES_STUDIO_RELAY_REPORT_SECRET } }
      : {}),
    maxPairedPhonesPerAccount: parsed.APIMES_STUDIO_RELAY_MAX_PAIRED_PHONES_PER_ACCOUNT,
    maxShareDevicesPerAccount: parsed.APIMES_STUDIO_RELAY_MAX_SHARE_DEVICES_PER_ACCOUNT,
    desktop:
      parsed.APIMES_STUDIO_RELAY_DESKTOP_ENABLED === 'true'
        ? {
            sessionMbps: parsed.APIMES_STUDIO_RELAY_DESKTOP_SESSION_MBPS,
            accountMbps: parsed.APIMES_STUDIO_RELAY_DESKTOP_ACCOUNT_MBPS,
            nodeMbps: parsed.APIMES_STUDIO_RELAY_DESKTOP_NODE_MBPS,
            sessions: parsed.APIMES_STUDIO_RELAY_DESKTOP_SESSIONS
          }
        : undefined,
    assignmentSigningKey: new TextEncoder().encode(
      parsed.APIMES_STUDIO_RELAY_ASSIGNMENT_SIGNING_KEY
    ),
    role: parsed.APIMES_STUDIO_RELAY_ROLE,
    cellId: ownCell.id,
    region: ownCell.region,
    cells,
    adminAudience: parsed.APIMES_STUDIO_RELAY_ADMIN_AUDIENCE,
    deployServiceAccount: parsed.APIMES_STUDIO_RELAY_DEPLOY_SERVICE_ACCOUNT,
    capacityServiceAccount: parsed.APIMES_STUDIO_RELAY_CAPACITY_SERVICE_ACCOUNT,
    asiaProofServiceAccount: parsed.APIMES_STUDIO_RELAY_ASIA_PROOF_SERVICE_ACCOUNT,
    monitorServiceAccount: parsed.APIMES_STUDIO_RELAY_MONITOR_SERVICE_ACCOUNT,
    fenceServiceAccount: parsed.APIMES_STUDIO_RELAY_FENCE_SERVICE_ACCOUNT,
    fenceBrokerServiceAccount: parsed.APIMES_STUDIO_RELAY_FENCE_BROKER_SERVICE_ACCOUNT,
    rehomeDirectorServiceAccount: parsed.APIMES_STUDIO_RELAY_REHOME_DIRECTOR_SERVICE_ACCOUNT,
    rehomeAudience: parsed.APIMES_STUDIO_RELAY_REHOME_AUDIENCE,
    shadowSeatFeedCells: parsed.APIMES_STUDIO_RELAY_SHADOW_SEAT_FEED_CELLS,
    reservePlacement: parsed.APIMES_STUDIO_RELAY_RESERVE_PLACEMENT,
    reserveRehomePercent: parsed.APIMES_STUDIO_RELAY_RESERVE_REHOME_PERCENT,
    runtimeServiceAccount:
      parsed.APIMES_STUDIO_RELAY_RUNTIME_SERVICE_ACCOUNT ?? parsed.APIMES_STUDIO_RELAY_DEPLOY_SERVICE_ACCOUNT,
    directorUrl,
    heartbeatAudience:
      parsed.APIMES_STUDIO_RELAY_HEARTBEAT_AUDIENCE ??
      (directorUrl || parsed.APIMES_STUDIO_RELAY_ROLE === 'director'
        ? new URL('/v1/admin/cell-heartbeat', directorUrl ?? publicUrl).toString()
        : undefined),
    imageDigest: parsed.APIMES_STUDIO_RELAY_IMAGE_DIGEST,
    connectionHardCap: ownCell.connectionHardCap,
    connectionUnobservedBound: ownCell.connectionUnobservedBound,
    adminJwksUrl: parsed.APIMES_STUDIO_RELAY_ADMIN_JWKS_URL,
    databasePoolMax,
    readinessJwksGraceMs: parsed.APIMES_STUDIO_RELAY_READINESS_JWKS_GRACE_MS,
    readinessSqlGraceMs: parsed.APIMES_STUDIO_RELAY_READINESS_SQL_GRACE_MS,
    publicAssignmentsEnabled: parsed.APIMES_STUDIO_RELAY_PUBLIC_ASSIGNMENTS_ENABLED,
    regionalPlacementEnabled: parsed.APIMES_STUDIO_RELAY_REGIONAL_PLACEMENT_ENABLED,
    regionCorrectionCohortPercent: parsed.APIMES_STUDIO_RELAY_REGION_CORRECTION_COHORT_PERCENT,
    publicAssignmentConcurrency: parsed.APIMES_STUDIO_RELAY_PUBLIC_ASSIGNMENT_CONCURRENCY,
    publicAssignmentQueueMax: parsed.APIMES_STUDIO_RELAY_PUBLIC_ASSIGNMENT_QUEUE_MAX,
    publicAssignmentWaitMs: parsed.APIMES_STUDIO_RELAY_PUBLIC_ASSIGNMENT_WAIT_MS,
    publicResolveConcurrency: RELAY_PUBLIC_RESOLVE_CONCURRENCY,
    publicResolveWaitMs: RELAY_PUBLIC_RESOLVE_WAIT_MS,
    publicAssignmentRetryAfterSeconds: parsed.APIMES_STUDIO_RELAY_PUBLIC_ASSIGNMENT_RETRY_AFTER_SECONDS,
    publicStickyConcurrency: parsed.APIMES_STUDIO_RELAY_PUBLIC_STICKY_CONCURRENCY,
    publicStickyQueueMax: parsed.APIMES_STUDIO_RELAY_PUBLIC_STICKY_QUEUE_MAX,
    publicStickyWaitMs: parsed.APIMES_STUDIO_RELAY_PUBLIC_STICKY_WAIT_MS,
    publicStickyRetryAfterSeconds: parsed.APIMES_STUDIO_RELAY_PUBLIC_STICKY_RETRY_AFTER_SECONDS,
    drainReturnConcurrency: parsed.APIMES_STUDIO_RELAY_DRAIN_RETURN_CONCURRENCY,
    drainReturnQueueMax: parsed.APIMES_STUDIO_RELAY_DRAIN_RETURN_QUEUE_MAX,
    drainReturnWaitMs: parsed.APIMES_STUDIO_RELAY_DRAIN_RETURN_WAIT_MS,
    drainReturnMaxRetryAfterSeconds: parsed.APIMES_STUDIO_RELAY_DRAIN_RETURN_MAX_RETRY_AFTER_SECONDS,
    databaseUrl: parsed.DATABASE_URL,
    dataDir: parsed.APIMES_STUDIO_RELAY_DATA_DIR,
    ...(edge ? { edge } : {})
  }
}

const RELAY_HOST_ID_PATTERN = /^[A-Za-z0-9_-]{16}$/

function hostIdList(value: string, name: string): Set<string> {
  const ids = value
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id.length > 0)
  for (const id of ids) {
    if (!RELAY_HOST_ID_PATTERN.test(id)) {
      throw new Error(`${name} has an invalid relay host id`)
    }
  }
  return new Set(ids)
}

function userIdList(value: string): Set<string> {
  const ids = value
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id.length > 0)
  for (const id of ids) {
    if (id.length > 128 || !/^[A-Za-z0-9_.:|-]+$/.test(id)) {
      throw new Error('APIMES_STUDIO_RELAY_EDGE_ALLOW_USERS has an invalid account id')
    }
  }
  return new Set(ids)
}

function parseEdgeConfig(
  parsed: z.infer<typeof EnvSchema>,
  publicUrl: string
): EdgeRelayConfig | undefined {
  if (parsed.APIMES_STUDIO_RELAY_ROLE !== 'director' || !parsed.APIMES_STUDIO_RELAY_EDGE_CELL_URL) {
    return undefined
  }
  const cellUrl = canonicalOrigin(parsed.APIMES_STUDIO_RELAY_EDGE_CELL_URL, 'APIMES_STUDIO_RELAY_EDGE_CELL_URL')
  if (cellUrl === publicUrl) {
    throw new Error('APIMES_STUDIO_RELAY_EDGE_CELL_URL must differ from the director')
  }
  const regions = parsed.APIMES_STUDIO_RELAY_EDGE_REGIONS.split(',')
    .map((region) => region.trim())
    .filter((region) => region.length > 0)
    .map((region) => RelayRegionSchema.parse(region))
  const adminKey = parsed.APIMES_STUDIO_RELAY_EDGE_ADMIN_SIGNING_KEY
  // The deployed edge keeps host data in its objects: without the key the director could not
  // push it, and hosts would land on an edge that holds none of their devices.
  if (adminKey === undefined) {
    throw new Error('APIMES_STUDIO_RELAY_EDGE_CELL_URL needs APIMES_STUDIO_RELAY_EDGE_ADMIN_SIGNING_KEY')
  }
  if (adminKey === parsed.APIMES_STUDIO_RELAY_ASSIGNMENT_SIGNING_KEY) {
    throw new Error('APIMES_STUDIO_RELAY_EDGE_ADMIN_SIGNING_KEY must differ from the assignment signing key')
  }
  return {
    cellUrl,
    adminSigningKey: new TextEncoder().encode(adminKey),
    rolloutPercent: parsed.APIMES_STUDIO_RELAY_EDGE_ROLLOUT_PERCENT,
    allowHosts: hostIdList(parsed.APIMES_STUDIO_RELAY_EDGE_ALLOW_HOSTS, 'APIMES_STUDIO_RELAY_EDGE_ALLOW_HOSTS'),
    allowUsers: userIdList(parsed.APIMES_STUDIO_RELAY_EDGE_ALLOW_USERS),
    denyHosts: hostIdList(parsed.APIMES_STUDIO_RELAY_EDGE_DENY_HOSTS, 'APIMES_STUDIO_RELAY_EDGE_DENY_HOSTS'),
    regions: new Set(regions),
    ...(parsed.APIMES_STUDIO_RELAY_EDGE_EXPORT_SKIP_AFTER_MS === undefined
      ? {}
      : { exportSkipAfterMs: parsed.APIMES_STUDIO_RELAY_EDGE_EXPORT_SKIP_AFTER_MS })
  }
}
