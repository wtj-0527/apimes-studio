import { AssignmentRejectionLogWindow } from '../assignment/assignment-rejection-log-window.js'
import { DesktopReportError, DeviceLimit, temporary } from './desktop-report.js'

export type Side = 'host' | 'device'
export type EndReason =
  | 'client_closed'
  | 'socket_error'
  // The other end's connection ended, so this one had to end too.
  | 'peer_ended'
  | 'replaced'
  | 'ticket_refused'
  | 'ticket_unavailable'
  | 'lease_expired'
  | 'revoked'
  | 'suspended'
  | 'account_limit'
  | 'busy'
  | 'backlog'
  | 'login_timeout'
  | 'protocol_error'
  | 'shutdown'
type CheckFailure = {
  outcome: 'refused' | 'temporary'
  cause: string
  // Null when no answer arrived or the relay itself refused the ticket.
  status: number | null
}
type Ended = {
  stage: 'login' | 'linked'
  // Random for each pair, so both ends can be matched without naming anyone.
  link?: string
  side: Side | null
  // The end whose connection ended the link, or the relay.
  first: Side | 'client' | 'relay'
  code: number
  reason: EndReason
  status?: number | null
  durationMs: number
  resumable: boolean
}
type Checked = CheckFailure & { link?: string; side: Side | null; stage: 'login' | 'renewal' }
type Line = { at: string } & (
  | ({ event: 'apimes_relay_desktop_ended' } & Ended)
  | ({ event: 'apimes_relay_desktop_check_failed' } & Checked)
)

const WINDOW_MS = 60_000
// 32 pairs with two ends and four reasons each.
const MAX_KEYS = 256

export class DesktopLog {
  private window: AssignmentRejectionLogWindow<Line>
  constructor(private cellId: string) {
    this.window = new AssignmentRejectionLogWindow<Line>({
      windowMs: WINDOW_MS,
      maxKeys: MAX_KEYS,
      onWindowClosed: ({ suppressed, sample }) => this.write(sample, suppressed)
    })
  }
  // The pairing only groups repeats and is never written.
  ended(entry: Ended, pairing = '') {
    this.record(`${pairing}:${entry.side}:${entry.stage}:${entry.reason}`, {
      at: new Date().toISOString(),
      event: 'apimes_relay_desktop_ended',
      ...entry
    })
  }
  checkFailed(entry: Checked, pairing = '') {
    this.record(`${pairing}:${entry.side}:${entry.stage}:${entry.cause}:${entry.status}`, {
      at: new Date().toISOString(),
      event: 'apimes_relay_desktop_check_failed',
      ...entry
    })
  }
  private record(key: string, line: Line) {
    if (this.window.admit(key, line)) {
      this.write(line, 0)
    }
  }
  private write(line: Line, suppressed: number) {
    const { cellId } = this
    console.warn(
      JSON.stringify({ ...line, purpose: 'desktop', cellId, ...(suppressed ? { suppressed } : {}) })
    )
  }
}

// Only fixed words leave here, because messages can hold addresses or parts of a ticket.
function checkFailure(error: unknown): CheckFailure {
  if (error instanceof DeviceLimit) {
    return { outcome: 'refused', cause: 'device_limit', status: 409 }
  }
  const outcome = temporary(error) ? 'temporary' : 'refused'
  if (error instanceof DesktopReportError) {
    return { outcome, cause: error.cause ?? 'other', status: error.status || null }
  }
  const { name, code }: { name?: string; code?: unknown } = error instanceof Error ? error : {}
  if (code === 'ERR_JWKS_TIMEOUT') {
    return { outcome: 'temporary', cause: 'keys_unavailable', status: null }
  }
  if (outcome === 'temporary') {
    return { outcome, cause: name === 'TypeError' ? 'network' : 'timeout', status: null }
  }
  return { outcome, cause: code === 'ERR_JWT_EXPIRED' ? 'expired' : 'invalid_ticket', status: null }
}

function endReason(error: unknown, failure?: CheckFailure): EndReason {
  if (failure) {
    return failure.outcome === 'refused' ? 'ticket_refused' : 'ticket_unavailable'
  }
  if (error instanceof DeviceLimit) {
    return 'account_limit'
  }
  const message = error instanceof Error ? error.message : ''
  if (message === 'expired') {
    return 'lease_expired'
  }
  return message === 'busy' || message === 'wrong pair' ? 'busy' : 'protocol_error'
}

// What one connection has to say about its end.
export class ConnectionLog {
  readonly since = performance.now()
  side?: Side
  refusal?: EndReason
  failure?: CheckFailure
  constructor(private log: DesktopLog) {}
  // A replayed ticket says that an earlier, unanswered check had spent it.
  checkFailed(error: unknown, pair?: { link: string; id: { grantId: string } }, replayed = false) {
    const failure = checkFailure(error)
    this.failure = replayed ? { ...failure, outcome: 'temporary' } : failure
    this.log.checkFailed(
      {
        ...this.failure,
        link: pair?.link,
        side: this.side ?? null,
        stage: pair ? 'renewal' : 'login'
      },
      pair?.id.grantId
    )
  }
  reason = (error: unknown) => endReason(error, this.failure)
  cause = (reason: EndReason) => ({ reason, by: this.side, status: this.failure?.status })
  // Ends a connection that never joined a pair.
  ended(code: number, stopped: boolean, resumable: boolean) {
    this.log.ended({
      stage: 'login',
      side: this.side ?? null,
      first: this.refusal || stopped ? 'relay' : (this.side ?? 'client'),
      code,
      reason: this.refusal ?? (stopped ? 'shutdown' : 'client_closed'),
      status: this.failure?.status,
      durationMs: Math.round(performance.now() - this.since),
      resumable
    })
  }
}
