import { z } from 'zod'
import { desktopRoutes, type DesktopRoute } from '../../shared/apimes/desktop-remote'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { createDiagnosticHistory, historyEntryFields } from './diagnostic-history'

// Why this computer's links to the user's other computers dropped or changed route. Kept apart from
// the phone's Relay history, so neither can push the other out.
const EVENTS = [
  'app-started',
  'computer-woke',
  'connected',
  'connect-failed',
  'route-changed',
  'path-lost',
  'path-restored',
  // The relay connection that authorizes the link. The link can outlive a drop of it.
  'control-lost',
  'control-restored',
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
const SIDES = ['host', 'device'] as const

const EntrySchema = lazyZodSchema(() =>
  z.object({
    ...historyEntryFields(),
    event: z.enum(EVENTS).catch('other'),
    side: z.enum(SIDES).optional().catch(undefined),
    route: z.enum(desktopRoutes).optional().catch(undefined),
    previousRoute: z.enum(desktopRoutes).optional().catch(undefined),
    reason: z
      .string()
      .transform((reason) => (KNOWN_REASONS.has(reason) ? reason : 'other'))
      .optional(),
    closeCode: z.number().int().min(1000).max(4999).optional().catch(undefined),
    /** The longest one, when repeats folded. */
    recoveryMs: z.number().int().nonnegative().optional().catch(undefined)
  })
)
type Entry = z.infer<typeof EntrySchema>

const history = createDiagnosticHistory<Entry>({
  schema: () => EntrySchema,
  same: (a, b) =>
    a.event === b.event &&
    a.side === b.side &&
    a.route === b.route &&
    a.previousRoute === b.previousRoute &&
    a.reason === b.reason &&
    a.closeCode === b.closeCode,
  // A link that flaps folds across its recoveries too; only a restart keeps drops apart.
  boundary: (entry) => entry.event === 'app-started',
  fold: (prior, next) =>
    prior.recoveryMs === undefined || next.recoveryMs === undefined
      ? next
      : { ...next, recoveryMs: Math.max(prior.recoveryMs, next.recoveryMs) }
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
  recoveryMs?: number
}

export function recordDesktopLink(event: DesktopLinkEvent, detail: DesktopLinkDetail = {}): void {
  const entry = EntrySchema.safeParse({
    at: new Date().toISOString(),
    event,
    ...detail,
    ...(detail.recoveryMs === undefined ? {} : { recoveryMs: Math.round(detail.recoveryMs) })
  })
  if (entry.success) {
    history.record(entry.data)
  }
}

/** The bundle's record; null on a computer that never linked to another. */
export function desktopLinkHistoryRecord(): Record<string, unknown> | null {
  const entries = history.entries()
  return entries.some(({ event }) => event !== 'app-started' && event !== 'computer-woke')
    ? { type: 'desktop-link-history', entries }
    : null
}

export const flushDesktopLinkHistory = history.flush
