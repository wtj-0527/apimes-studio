import { z } from 'zod'
import { desktopRoutes, type DesktopRoute } from '../../shared/apimes/desktop-remote'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { createDiagnosticHistory, historyEntryFields } from './diagnostic-history'

// Why this computer's links to the user's other computers dropped or changed route. Kept apart from
// the phone's Relay history, so neither can push the other out.
const EVENTS = [
  'app-started',
  'computer-woke',
  // Only that it happened, never which network or proxy.
  'network-changed',
  'proxy-changed',
  'connected',
  'connect-failed',
  'route-changed',
  'path-lost',
  'path-restored',
  // The relay connection that authorizes the link. The link can outlive a drop of it.
  'control-lost',
  'control-restored',
  // Asking the service for the next ticket. A failure drops nothing by itself.
  'ticket-failed',
  'ticket-restored',
  'ticket-direct',
  'lan-missed',
  'session-ended',
  'queue-full',
  'terminal-lost',
  'terminal-restored',
  'other'
] as const
export type DesktopLinkEvent = Exclude<(typeof EVENTS)[number], 'other'>

// Reasons can carry text from a server or a library: only codes listed here are kept.
const KNOWN_REASONS = new Set<string>([
  'account_inactive',
  'authorization_changed',
  'authorization_denied',
  'authorization_disabled',
  'authorization_expired',
  'conflict',
  'connection_closed',
  'data_socket_close',
  'delivery_failed',
  'desktop_account_limit',
  'desktop_disabled',
  'device_limit',
  'dial_failed',
  'exchange_timeout',
  'expired',
  'forbidden',
  'heartbeat_timeout',
  'invalid_authorization',
  'invalid_lease_ack',
  'invalid_proof',
  'invalid_token',
  'lan_disabled',
  'lan_no_address',
  'lan_not_verified',
  'lan_timeout',
  'lan_unreachable',
  'lease_failed',
  'lease_timeout',
  'network_changed',
  'network_error',
  'path_closed',
  'paused',
  'peer_ended',
  'peer_offline',
  'preferred_route',
  'protocol_error',
  'queue_full',
  'ready_timeout',
  'reconnected',
  'recovery_expired',
  'relay_daily_limit',
  'relay_lost',
  'relay_protocol_error',
  'relay_queue_closed',
  'relay_ticket_elapsed',
  'relay_unavailable',
  'renewed',
  'reply',
  'request',
  'result_overflow',
  'revoked',
  'rollback',
  'route_disabled',
  'route_silent',
  'signal_error',
  'signal_lost',
  'signaling_failed',
  'signaling_timeout',
  'socket_close',
  'stream',
  'studio_plan_required'
])
const TICKET_STEPS = ['clock', 'account', 'send', 'answer'] as const
const milliseconds = () => z.number().int().nonnegative().optional().catch(undefined)
const reasonCode = () =>
  z
    .string()
    .transform((reason) => (KNOWN_REASONS.has(reason) ? reason : 'other'))
    .optional()
const flag = () => z.boolean().optional().catch(undefined)
const SIDES = ['host', 'device'] as const

const EntrySchema = lazyZodSchema(() =>
  z.object({
    ...historyEntryFields(),
    event: z.enum(EVENTS).catch('other'),
    side: z.enum(SIDES).optional().catch(undefined),
    route: z.enum(desktopRoutes).optional().catch(undefined),
    previousRoute: z.enum(desktopRoutes).optional().catch(undefined),
    reason: reasonCode(),
    /** Why each kind of address did not work, never which address. */
    lan: reasonCode(),
    tailscale: reasonCode(),
    otherAddress: reasonCode(),
    closeCode: z.number().int().min(1000).max(4999).optional().catch(undefined),
    /** How far a ticket request got, and the answer it got. */
    step: z.enum(TICKET_STEPS).optional().catch(undefined),
    httpStatus: z.number().int().min(100).max(599).optional().catch(undefined),
    systemProxy: flag(),
    direct: flag(),
    relayResume: flag(),
    renewal: flag(),
    pathSwitching: flag(),
    /** The longest ones, when repeats folded. */
    recoveryMs: milliseconds(),
    requestMs: milliseconds(),
    /** Since the other end was last heard. */
    silentMs: milliseconds()
  })
)
type Entry = z.infer<typeof EntrySchema>
const IDENTITY = [
  'event',
  'side',
  'route',
  'previousRoute',
  'reason',
  'closeCode',
  'step',
  'httpStatus',
  'systemProxy',
  'direct',
  'relayResume',
  'renewal',
  'pathSwitching',
  'lan',
  'tailscale',
  'otherAddress'
] as const
const DURATIONS = ['recoveryMs', 'requestMs', 'silentMs'] as const

const history = createDiagnosticHistory<Entry>({
  schema: () => EntrySchema,
  same: (a, b) => IDENTITY.every((key) => a[key] === b[key]),
  // A link that flaps folds across its recoveries too; only a restart keeps drops apart.
  boundary: (entry) => entry.event === 'app-started',
  fold: (prior, next) => ({
    ...next,
    ...Object.fromEntries(
      DURATIONS.flatMap((key) =>
        next[key] === undefined ? [] : [[key, Math.max(prior[key] ?? 0, next[key])]]
      )
    )
  })
})

/** Loads what the last run saved, then starts saving. Never called where local diagnostics are off. */
export function openDesktopLinkHistory(path: string): Promise<void> {
  recordDesktopLink('app-started')
  return history.open(path)
}

export type DesktopLinkDetail = {
  side?: 'host' | 'device'
  route?: DesktopRoute
  previousRoute?: DesktopRoute
  reason?: string
  closeCode?: number
  step?: (typeof TICKET_STEPS)[number]
  httpStatus?: number
  systemProxy?: boolean
  direct?: boolean
  relayResume?: boolean
  renewal?: boolean
  pathSwitching?: boolean
  lan?: string
  tailscale?: string
  otherAddress?: string
  recoveryMs?: number
  requestMs?: number
  silentMs?: number
}

export function recordDesktopLink(event: DesktopLinkEvent, detail: DesktopLinkDetail = {}): void {
  const entry = EntrySchema.safeParse({
    at: new Date().toISOString(),
    event,
    ...detail,
    ...Object.fromEntries(
      DURATIONS.map((key) => [key, detail[key] === undefined ? undefined : Math.round(detail[key])])
    )
  })
  if (entry.success) {
    history.record(entry.data)
  }
}

const COMPUTER_EVENTS = new Set<Entry['event']>([
  'app-started',
  'computer-woke',
  'network-changed',
  'proxy-changed'
])

/** The bundle's record; null on a computer that never linked to another. */
export function desktopLinkHistoryRecord(): Record<string, unknown> | null {
  const entries = history.entries()
  return entries.some(({ event }) => !COMPUTER_EVENTS.has(event))
    ? { type: 'desktop-link-history', entries }
    : null
}

export const flushDesktopLinkHistory = history.flush
