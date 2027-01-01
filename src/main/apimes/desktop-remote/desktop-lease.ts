import { serverNow } from '../../network/server-clock'
import { answerRelayHostChallenge } from '../../runtime/mobile-cloud-relay/control-channel/relay-host-proof'
import type { E2EEKeypair } from '../../runtime/rpc/server/pairing/e2ee-keypair'
import { relayChoice, type RelayAnswer } from './desktop-relay-choice'
import { AuthorizationUnavailable } from './desktop-authorization-response'
import { waitForPromiseWithSignal } from '../../../shared/concurrency/abort-signal-reason'
import type WebSocket from 'ws'
import type { DesktopRoute } from '../../../shared/apimes/desktop-remote'
import type { DesktopControl } from './desktop-control'
import type { TicketTrace } from './desktop-ticket'
export const refusals = new Set([
  'expired',
  'revoked',
  'desktop_account_limit',
  'account_inactive',
  'studio_plan_required',
  'relay_daily_limit',
  'desktop_disabled',
  'forbidden',
  'invalid_proof',
  'invalid_token',
  'device_limit',
  'conflict'
])
export const isRefusal = (error: unknown) =>
  error instanceof Error && error.message !== 'expired' && refusals.has(error.message)
export const bypassesRelay = (route?: DesktopRoute) => route === 'direct' || route === 'peer'
// Renewing a 30s ticket at 7s outlasts a 20s outage. The relay rejects renewals within 1.5s.
// A link that carries its data elsewhere and survives its ticket can do with a third of them.
export const renewalDelay = (start: number, { independent, online, route }: DesktopControl) =>
  Math.max(
    2000,
    start + (independent && online && bypassesRelay(route) ? 20000 : 7000) - performance.now()
  )
export type Ticket = { ticket: string; deadline: number; start: number; relay: string }
// The relay may acknowledge any ticket sent since its last answer, so count on the oldest.
export const oldest = (sent: Ticket | undefined, next: Ticket) =>
  sent && sent.deadline < next.deadline ? sent : next
export type Lease = RelayAnswer & {
  serverNow: number
  ticket: string
  planExpiresAt: number
  expiresAt: number
}
export function ticketFailure(error: unknown) {
  const reason = error instanceof Error ? error.message : ''
  return refusals.has(reason) || reason === 'peer_offline' || reason === 'lease_timeout'
    ? reason
    : 'lease_failed'
}
const retryAfter = new WeakMap<DesktopControl, number>()
export async function acquireTicket(control: DesktopControl, renewal = false) {
  const wait = (retryAfter.get(control) ?? 0) - performance.now()
  if (wait > 0) {
    throw new AuthorizationUnavailable(wait)
  }
  const choice = relayChoice(control.grant.grantId)
  const start = performance.now()
  const trace: TicketTrace = { step: 'clock', deadline: renewal ? start + 4000 : undefined }
  // Four 4s attempts plus 250/500/1000ms backoff fit inside the remaining 20s.
  const timeout = new AbortController()
  const timer = renewal
    ? setTimeout(() => timeout.abort(new Error('lease_timeout')), 4000)
    : undefined
  const signal = renewal ? AbortSignal.any([control.signal, timeout.signal]) : undefined
  const l = await waitForPromiseWithSignal(
    control.api.call(
      'lease',
      { grantId: control.grant.grantId, revision: 1, ...choice.request() },
      undefined,
      signal,
      trace
    ),
    signal
  )
    .finally(() => clearTimeout(timer))
    .catch((error) => {
      if (!control.signal.aborted) {
        control.log?.ticketFailed(ticketFailure(error), trace, performance.now() - start)
      }
      if (error instanceof AuthorizationUnavailable && error.retryMs > 0) {
        retryAfter.set(
          control,
          performance.now() + Math.min(2147483646, error.retryMs + Math.random() * 250)
        )
      }
      if (
        error instanceof Error &&
        error.message === 'peer_offline' &&
        !control.signal.aborted &&
        !control.route
      ) {
        control.offline?.()
      }
      // Forbidden: this computer signed in again, and the pairing belongs to the sign-in before.
      if (
        error instanceof Error &&
        (error.message === 'revoked' ||
          (error.message === 'forbidden' && control.side === 'device')) &&
        !control.signal.aborted
      ) {
        control.revoke()
      }
      throw error
    })
  if (control.signal.aborted) {
    throw new Error('closed')
  }
  if (trace.direct) {
    control.log?.ticketDirect(performance.now() - start)
  }
  const deadline = start + Math.min(30000, l.planExpiresAt - l.serverNow, l.expiresAt - l.serverNow)
  if (!Number.isFinite(deadline) || deadline <= performance.now()) {
    throw new Error('expired')
  }
  const relay = choice.take(l, control.api.config.relayDirectorUrl)
  return { ticket: l.ticket, deadline, start, relay }
}
export function authenticateRelay(
  control: DesktopControl,
  ws: WebSocket,
  nonce: string,
  ticket: string
) {
  const signature = Buffer.from(
    control.api.sign(Buffer.from(`apimes-desktop-relay-v1\n${nonce}\n${ticket}`))
  ).toString('base64url')
  ws.send(
    JSON.stringify({
      signature,
      requestId: control.correlated ? nonce : undefined,
      ticket,
      publicKey: control.api.publicKey,
      hostPublicKeyB64: control.grant.hostPublicKeyB64
    })
  )
}
export function answerChallenge(
  control: DesktopControl,
  host: E2EEKeypair,
  relayOrigin: string,
  challenge: Parameters<typeof answerRelayHostChallenge>[0]
) {
  return answerRelayHostChallenge(challenge, {
    now: serverNow,
    relayOrigin,
    userId: control.api.userId,
    profileId: control.grant.grantId,
    organizationId: '',
    relayHostId: control.grant.hostId,
    hostPublicKey: host.publicKey,
    hostSecretKey: host.secretKey,
    assignmentEpoch: 1,
    resumeRequested: false
  })
}

import type { DesktopApi } from './desktop-api'
export type LeaseApi = Partial<Pick<DesktopApi, 'authority'>> &
  Pick<DesktopApi, 'userId' | 'publicKey' | 'sign' | 'current' | 'config'> & {
    call(
      action: 'lease',
      data: object,
      operationId?: string,
      signal?: AbortSignal,
      trace?: TicketTrace
    ): Promise<Lease>
  }
