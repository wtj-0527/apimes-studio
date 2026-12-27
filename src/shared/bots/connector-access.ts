// APIMes fork layer: whether this host's account may use the connector service (GitHub event wakes
// and webhook triggers), which comes with a Studio subscription. Main composes it; every surface reads it.

export const CONNECTOR_ACCESS_STATES = [
  'off',
  'signed-out',
  'needs-sign-in',
  'trial-available',
  'plan-required',
  'lapsed',
  'ok',
  'device-not-allowed',
  'unreachable'
] as const

export type ConnectorAccessState = (typeof CONNECTOR_ACCESS_STATES)[number]

export type ConnectorAccess = {
  state: ConnectorAccessState
  /** The Studio plan's end (ms): when it ends on `ok`, when it ended on `lapsed`. */
  expiresAt?: number
  /** `lapsed`: when the connector drops this account's GitHub links and webhook URLs. */
  purgeAt?: number
  /** `trial-available`: the free trial's length. */
  trialDays?: number
  /** `ok` on the free trial. */
  trial?: boolean
  /** `ok` ending within CONNECTOR_PLAN_EXPIRING_SOON_DAYS. */
  expiringSoon?: boolean
  /** Whether this host's connector takes GitHub event wakes and webhooks (its hello says; assumed until it does). */
  github: boolean
  webhooks: boolean
}

export const CONNECTOR_ACCESS_OFF: ConnectorAccess = Object.freeze({
  state: 'off',
  github: false,
  webhooks: false
})

/** The connector keeps a lapsed account's GitHub links and webhook URLs this long. */
export const CONNECTOR_PLAN_KEEP_DAYS = 30
export const TRIAL_WARNING_MS = 3 * 86400000
export const CONNECTOR_PLAN_EXPIRING_SOON_DAYS = 7
const DAY_MS = 24 * 60 * 60 * 1000

/** The capability flags and plan facts the account service sends for the connector. */
export const CONNECTOR_USE_FLAG = 'connector.use'
export const STUDIO_TRIAL_FLAG = 'studio.trial'

export type ConnectorStudioPlan = { expiresAt: number | null; trialDays: number; trial?: boolean }

export type ConnectorAccessInput = {
  /** False on builds whose connector needs no plan (upstream). */
  gated: boolean
  /** A development connector address is set: an account the service hasn't flagged may still connect. */
  override: boolean
  status: 'signed-out' | 'needs-sign-in' | 'unreachable' | 'refused' | 'ok'
  /** The cloud's code for the refusal that stopped the connection, if one did. */
  stop: string | null
  flags: Readonly<Record<string, boolean>> | null
  plan: ConnectorStudioPlan | null
  features: ReadonlySet<string> | null
  now: number
}

/** Plan and device refusals that stop the connection until the account's capabilities change. */
export const CONNECTOR_PLAN_REQUIRED = 'studio_plan_required'
export const CONNECTOR_DEVICE_NOT_ALLOWED = 'device_not_allowed'

/** Whether the account may hold the connection now: background work never connects without it. */
export function connectorEntitled(
  input: Pick<ConnectorAccessInput, 'gated' | 'override' | 'flags'>
): boolean {
  if (!input.gated) {
    return true
  }
  const use = input.flags?.[CONNECTOR_USE_FLAG]
  return use === true || (input.override && use === undefined)
}

export function connectorAccessOf(input: ConnectorAccessInput): ConnectorAccess {
  const { features } = input
  const offers = {
    github: features ? features.has('triggers.github2') : true,
    webhooks: features ? features.has('webhooks') : true
  }
  if (input.status === 'signed-out' || input.status === 'needs-sign-in') {
    return { state: input.status, ...offers }
  }
  if (!input.gated) {
    return { state: input.status === 'unreachable' ? 'unreachable' : 'ok', ...offers }
  }
  const use = input.flags?.[CONNECTOR_USE_FLAG]
  if (use === undefined && !input.override) {
    return CONNECTOR_ACCESS_OFF
  }
  if (input.stop === CONNECTOR_DEVICE_NOT_ALLOWED) {
    return { state: 'device-not-allowed', ...offers }
  }
  const expiresAt = input.plan?.expiresAt ?? null
  if (use === false || input.stop === CONNECTOR_PLAN_REQUIRED) {
    if (input.flags?.[STUDIO_TRIAL_FLAG] === true) {
      return { state: 'trial-available', trialDays: input.plan?.trialDays ?? 0, ...offers }
    }
    if (expiresAt !== null && expiresAt <= input.now) {
      return {
        state: 'lapsed',
        ...(input.plan?.trial ? { trial: true } : {}),
        expiresAt,
        purgeAt: expiresAt + CONNECTOR_PLAN_KEEP_DAYS * DAY_MS,
        ...offers
      }
    }
    return { state: 'plan-required', ...offers }
  }
  if (input.status === 'unreachable') {
    return { state: 'unreachable', ...offers }
  }
  return {
    state: 'ok',
    ...(expiresAt !== null && expiresAt > input.now
      ? {
          expiresAt,
          ...(input.plan?.trial ? { trial: true } : {}),
          ...(expiresAt - input.now <=
          (input.plan?.trial ? TRIAL_WARNING_MS : CONNECTOR_PLAN_EXPIRING_SOON_DAYS * DAY_MS)
            ? { expiringSoon: true }
            : {})
        }
      : {}),
    ...offers
  }
}

/** Whether the owner must subscribe before sharing an agent: nothing of a share leaves this host until then. */
export function sharingNeedsPlan({ state }: Pick<ConnectorAccess, 'state'>): boolean {
  return state === 'trial-available' || state === 'plan-required' || state === 'lapsed'
}

/** The capabilities' `studioPlan`, as the account service sent it; unreadable is none. */
export function readConnectorStudioPlan(value: unknown): ConnectorStudioPlan | undefined {
  if (!isRecord(value)) {
    return undefined
  }
  const { expiresAt, trialDays, trial } = value
  return {
    expiresAt: typeof expiresAt === 'number' && Number.isFinite(expiresAt) ? expiresAt : null,
    trialDays:
      typeof trialDays === 'number' && Number.isInteger(trialDays) && trialDays > 0 ? trialDays : 0,
    ...(trial === true ? { trial: true } : {})
  }
}

/** A host's `connectorAccess` as it came over the wire; absent (an older host) or unreadable is off. */
export function readConnectorAccess(value: unknown): ConnectorAccess {
  if (!isRecord(value)) {
    return CONNECTOR_ACCESS_OFF
  }
  const record = value
  const state = CONNECTOR_ACCESS_STATES.find((known) => known === record.state)
  if (!state) {
    return CONNECTOR_ACCESS_OFF
  }
  const time = (key: string): number | undefined => {
    const at = record[key]
    return typeof at === 'number' && Number.isFinite(at) ? at : undefined
  }
  const expiresAt = time('expiresAt')
  const purgeAt = time('purgeAt')
  const trialDays = time('trialDays')
  return {
    state,
    ...(expiresAt !== undefined ? { expiresAt } : {}),
    ...(purgeAt !== undefined ? { purgeAt } : {}),
    ...(trialDays !== undefined ? { trialDays } : {}),
    ...(record.trial === true ? { trial: true } : {}),
    ...(record.expiringSoon === true ? { expiringSoon: true } : {}),
    github: record.github === true,
    webhooks: record.webhooks === true
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
