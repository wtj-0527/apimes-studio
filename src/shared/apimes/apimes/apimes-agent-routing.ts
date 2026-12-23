// APIMes fork layer (see docs/apimes/FORK.md): APIMes is APIMes's only AI provider. Once the user signs in,
// the agents in apimes-agent-wiring.ts (Claude Code, Codex, Pi) send their model traffic to APIMes
// with the user's Token Plan key, each in its own protocol. The routing is written into Orca's own per-agent launch settings (Environment and
// Arguments in Settings > Agents), so every launch path (terminals, chats, bots) picks it up and
// the user can see it. The key lives there and nowhere else; signing out removes it.

export const APIMES_DEFAULT_BASE_URL = 'https://www.apimes.com'
/** Where people buy or renew a Token Plan. */
export const APIMES_PURCHASE_URL = 'https://www.apimes.com/token-plan'
/** Where people subscribe to Studio: phones reach the desktop through the relay only with it. */
export const APIMES_STUDIO_PLAN_URL = 'https://www.apimes.com/studio-plan'
/** Usage is a request to APIMes, so views refresh it far less often than the local key status. */
export const APIMES_USAGE_POLL_MS = 5 * 60_000

/** Claude Code reads these; ANTHROPIC_AUTH_TOKEN is sent as a bearer token without a key prompt. */
export const CLAUDE_BASE_URL_ENV = 'ANTHROPIC_BASE_URL'
export const CLAUDE_TOKEN_ENV = 'ANTHROPIC_AUTH_TOKEN'
/** Where agents that name their key's environment variable read it: Codex's provider `env_key`,
 *  Pi's models.json `apiKey`. The key stays in launch settings, never in their config files. */
export const APIMES_KEY_ENV = 'APIMES_KEY'
export const CODEX_KEY_ENV = APIMES_KEY_ENV
export const CODEX_PROVIDER_ID = 'apimes'
/** Codex offers its built-in image tool on a custom provider only when this header is non-empty;
 *  the value matches the Codex config the APIMes site hands out. */
const CODEX_IMAGE_TOOL_HEADER = 'x-openai-actor-authorization'
const CODEX_IMAGE_TOOL_KEY = `model_providers.${CODEX_PROVIDER_ID}.http_headers.${CODEX_IMAGE_TOOL_HEADER}`
const CODEX_IMAGE_TOOL_CONFIG = `${CODEX_IMAGE_TOOL_KEY}=local-image-extension`

/**
 * Codex has no base-URL environment variable, so the provider comes from `-c` config overrides.
 * Codex parses each value as TOML and keeps it as a plain string when that fails, so no value
 * needs quoting and the flags survive every shell Orca launches through.
 */
export function apimesCodexArgs(baseUrl: string): string {
  const root = `model_providers.${CODEX_PROVIDER_ID}`
  return [
    `-c model_provider=${CODEX_PROVIDER_ID}`,
    `-c ${root}.name=APIMes`,
    `-c ${root}.base_url=${trimBaseUrl(baseUrl)}/v1`,
    `-c ${root}.env_key=${CODEX_KEY_ENV}`,
    `-c ${root}.wire_api=responses`,
    `-c ${CODEX_IMAGE_TOOL_CONFIG}`
  ].join(' ')
}

function codexProviderArgPattern(providerId: string): RegExp {
  return new RegExp(
    `\\s*-c\\s+(?:model_provider=${providerId}|model_providers\\.${providerId}\\.\\S+)(?=\\s|$)`,
    'g'
  )
}

/** The user's own Codex arguments without the APIMes provider flags (`providerId` names an older
 *  spelling of the provider, apimes-legacy-names.ts). */
export function withoutApimesCodexArgs(args: string, providerId = CODEX_PROVIDER_ID): string {
  return args.replace(codexProviderArgPattern(providerId), '').trim()
}

/** The user's Codex arguments followed by the APIMes provider flags (replacing older ones). */
export function withApimesCodexArgs(args: string, baseUrl: string): string {
  const own = withoutApimesCodexArgs(args)
  return own ? `${own} ${apimesCodexArgs(baseUrl)}` : apimesCodexArgs(baseUrl)
}

// The last flag older versions wrote, plain or quoted as a recorded launch command renders it.
const CODEX_LAST_OLD_ARG = new RegExp(
  `(['"]?)-c\\1 (['"]?)model_providers\\.${CODEX_PROVIDER_ID}\\.wire_api=responses\\2(?=\\s|$)`
)

/** Saved Codex arguments (or a recorded launch command) from before the image tool header, with the
 *  header added in the same quoting; any other text is returned as it is. */
export function withApimesCodexImageTool(args: string): string {
  return args.includes(`${CODEX_IMAGE_TOOL_KEY}=`)
    ? args
    : args.replace(
        CODEX_LAST_OLD_ARG,
        (match, flagQuote: string, valueQuote: string) =>
          `${match} ${flagQuote}-c${flagQuote} ${valueQuote}${CODEX_IMAGE_TOOL_CONFIG}${valueQuote}`
      )
}

/** Saved per-agent arguments with Codex's APIMes flags brought up to date, on every profile load. */
export function withSavedApimesCodexArgsCurrent<T extends { codex?: string }>(agentArgs: T): T {
  return agentArgs.codex
    ? { ...agentArgs, codex: withApimesCodexImageTool(agentArgs.codex) }
    : agentArgs
}

export function trimBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '')
}

/** Self-hosted testing may point APIMes at another APIMes; production uses www.apimes.com. */
export function apimesBaseUrl(
  env: Readonly<Record<string, string | undefined>> = process.env
): string {
  return trimBaseUrl(env.APIMES_BASE_URL?.trim() || APIMES_DEFAULT_BASE_URL)
}

/** The APIMes key Claude Code is routed with, when its env points at `baseUrl`. */
export function readApimesKey(
  claudeEnv: Readonly<Record<string, string>>,
  baseUrl: string
): string | null {
  const url = claudeEnv[CLAUDE_BASE_URL_ENV]
  const key = claudeEnv[CLAUDE_TOKEN_ENV]?.trim()
  return url && trimBaseUrl(url) === trimBaseUrl(baseUrl) && key ? key : null
}

/** Shown instead of the key: enough to recognise it, never enough to use it. */
export function apimesKeyHint(key: string): string {
  return key.length <= 8 ? '••••' : `${key.slice(0, 3)}••••${key.slice(-4)}`
}

export type ApimesStatus = {
  connected: boolean
  baseUrl: string
  keyHint: string | null
  /** Codex arguments carry the APIMes provider. */
  codexRouted: boolean
}

export type ApimesDeviceCode = {
  deviceCode: string
  userCode: string
  verificationUri: string
  verificationUriComplete: string
  expiresIn: number
  interval: number
}

export type ApimesDevicePoll =
  | { state: 'pending' | 'slow_down' | 'denied' | 'expired' }
  | { state: 'approved'; status: ApimesStatus }

export type ApimesUsageWindow = { window: string; usedPercent: number; resetAt: string | null }

/**
 * `name` is the seat's card title on the APIMes Token Plan page (APIMes names internal seats by
 * account). `id` is the order number, only for keying: titles can repeat.
 */
export type ApimesUsageSeat = {
  id: string
  name: string
  /** The plan's product line; null when APIMes does not say (older servers). */
  platform: ApimesPlatform | null
  windows: ApimesUsageWindow[]
  /** The order number the unified-key switch names; null when APIMes sends none. */
  orderNo: string | null
  /** Whether the unified key uses this seat; null when APIMes has no switch (older servers). */
  unifiedEnabled: boolean | null
}

/** The answer of switching a seat for the unified key. */
export type ApimesUnifiedSeatResult = { ok: true; enabled: boolean } | { ok: false; error: string }

export type ApimesPlatform = 'claude' | 'codex'

export type ApimesUsage = {
  planName: string | null
  valid: boolean
  /** Per window, the tightest of the user's seats. */
  windows: ApimesUsageWindow[]
  /** The unified key's seats (Claude, Codex, ...); empty for a single-seat key. */
  seats: ApimesUsageSeat[]
  /** Only a single-seat key reports today's requests and tokens. */
  today: { requests: number; totalTokens: number } | null
}

/**
 * Narrows APIMes `GET /v1/usage`. The unified key (what sign-in hands out) answers with an owner
 * summary: `rate_limits` (5h / 7d, tightest seat) and `token_plan_summary.seats`. A single-seat
 * key answers with `token_plan.windows` and `usage.today`. See APIMes
 * backend/internal/modules/tokenplan/reads.go.
 */
export function parseApimesUsage(body: unknown): ApimesUsage {
  const root = isRecord(body) ? body : {}
  const summary = isRecord(root.token_plan_summary) ? root.token_plan_summary : null
  const plan = isRecord(root.token_plan) ? root.token_plan : {}
  const usage = isRecord(root.usage) ? root.usage : {}
  const today = isRecord(usage.today) ? usage.today : null
  return {
    planName: typeof root.planName === 'string' ? root.planName : null,
    valid: root.isValid !== false,
    windows: parseWindows(Array.isArray(root.rate_limits) ? root.rate_limits : plan.windows),
    seats: (summary && Array.isArray(summary.seats) ? summary.seats : [])
      .filter(isRecord)
      .map((seat, index) => {
        const orderNo = typeof seat.order_no === 'string' ? seat.order_no : ''
        return {
          id: orderNo || `seat-${index}`,
          name: typeof seat.name === 'string' ? seat.name : '',
          platform: seat.platform === 'claude' || seat.platform === 'codex' ? seat.platform : null,
          windows: parseWindows(seat.windows),
          orderNo: orderNo || null,
          unifiedEnabled: typeof seat.unified_enabled === 'boolean' ? seat.unified_enabled : null
        }
      }),
    today: today
      ? { requests: toNumber(today.requests), totalTokens: toNumber(today.total_tokens) }
      : null
  }
}

function parseWindows(value: unknown): ApimesUsageWindow[] {
  return (Array.isArray(value) ? value : []).filter(isRecord).map((entry) => ({
    window: typeof entry.window === 'string' ? entry.window : '',
    // Seat windows say used_percent; the summary's rate_limits say used (unit percent).
    usedPercent: clampPercent(entry.used_percent ?? entry.used),
    resetAt: typeof entry.reset_at === 'string' ? entry.reset_at : null
  }))
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function toNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

function clampPercent(value: unknown): number {
  return Math.min(100, Math.max(0, toNumber(value)))
}
