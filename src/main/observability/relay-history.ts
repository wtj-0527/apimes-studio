import { z } from 'zod'
import { MOBILE_RELAY_STATUSES } from '#shared/remote-runtime/relay/mobile-relay-status'
import { lazyZodSchema } from '#shared/schema/lazy-zod-schema'
import { createDiagnosticHistory, historyEntryFields } from './diagnostic-history'

// This computer's own view of its Relay link, for "the phone says my computer is not connected".
const EVENTS = [
  'app-started',
  'computer-woke',
  'status',
  'unavailable',
  'control-closed',
  'control-torn-down',
  'reconnect-failed',
  'phone-attach-failed',
  'other'
] as const
export type RelayHistoryEvent = Exclude<(typeof EVENTS)[number], 'other'>

// The relay names its own errors, so a pattern would let a name through: only codes listed here are kept.
const KNOWN_CODES = new Set<string>([
  ...MOBILE_RELAY_STATUSES,
  'signed_out',
  'not_entitled',
  'identity_changed',
  'rate_limited',
  'clock_skew',
  'network',
  'tls_untrusted',
  'connect_timeout',
  'proxy_policy_unavailable',
  'control_not_active',
  'control_closed',
  'control_closed_before_activation',
  'control_connect_timeout',
  'control_request_timeout',
  'control_rebind_origin_mismatch',
  'control_error_unknown_control_message',
  'control_error_control_operation_failed',
  'control_error_database_transient',
  'control_error_rate_limit_exceeded',
  'probe-unanswered',
  'silence-limit',
  'unopened',
  'slow'
])
const NUMBERED_CODE =
  /^(?:(?:control_closed_)?[1-4]\d{3}|director_(?:token_exchange|assignment)_[1-5]\d{2})$/

function knownCode(code: string): string {
  return KNOWN_CODES.has(code) || NUMBERED_CODE.test(code) ? code : 'other'
}

const RelayHistoryEntrySchema = lazyZodSchema(() =>
  z.object({
    ...historyEntryFields(),
    event: z.enum(EVENTS).catch('other'),
    code: z.string().transform(knownCode).optional()
  })
)
type RelayHistoryEntry = z.infer<typeof RelayHistoryEntrySchema>

const history = createDiagnosticHistory<RelayHistoryEntry>({
  schema: () => RelayHistoryEntrySchema,
  same: (a, b) => a.event === b.event && a.code === b.code,
  // Never folds past a working connection or a restart, so each drop and start keeps its own time.
  boundary: (entry) => entry.code === 'registered' || entry.event === 'app-started'
})

let opening: Promise<void> | null = null

/** Loads what the last run saved, then starts saving. Never called where local diagnostics are off. */
export function openRelayHistory(path: string): Promise<void> {
  if (!opening) {
    recordRelayHistory('app-started')
    opening = history.open(path).finally(() => {
      opening = null
    })
  }
  return opening
}

export function recordRelayHistory(event: RelayHistoryEvent, code?: string): void {
  const safeCode = code === undefined ? undefined : knownCode(code)
  if (event === 'status' && currentStatus()?.code === safeCode) {
    return
  }
  history.record({
    at: new Date().toISOString(),
    event,
    ...(safeCode === undefined ? {} : { code: safeCode })
  })
}

// Null until this run reports one.
function currentStatus(): { code?: string; since: string } | null {
  const last = history
    .entries()
    .findLast(({ event }) => event === 'status' || event === 'app-started')
  return last?.event === 'status' ? { code: last.code, since: last.at } : null
}

/** The bundle's Relay record; null when this computer has no Relay history. */
export function relayHistoryRecord(): Record<string, unknown> | null {
  const entries = history.entries()
  return entries.length === 0 ? null : { type: 'relay-history', status: currentStatus(), entries }
}

export const flushRelayHistory = history.flush
