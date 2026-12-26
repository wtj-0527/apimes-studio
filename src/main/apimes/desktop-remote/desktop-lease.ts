import { waitForPromiseWithSignal } from '../../../shared/concurrency/abort-signal-reason'
import type WebSocket from 'ws'
import type { DesktopControl } from './desktop-control'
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
export type Ticket = { ticket: string; deadline: number }
export type Lease = { serverNow: number; ticket: string; planExpiresAt: number; expiresAt: number }
export async function acquireTicket(control: DesktopControl, renewal = false) {
  const start = performance.now()
  // Four 4s attempts plus 250/500/1000ms backoff fit inside the remaining 20s.
  const timeout = new AbortController()
  const timer = renewal
    ? setTimeout(() => timeout.abort(new Error('lease_timeout')), 4000)
    : undefined
  const signal = renewal ? AbortSignal.any([control.signal, timeout.signal]) : undefined
  const l = await waitForPromiseWithSignal(
    control.api.call('lease', { grantId: control.grant.grantId, revision: 1 }, undefined, signal),
    signal
  )
    .finally(() => clearTimeout(timer))
    .catch((error) => {
      if (
        error instanceof Error &&
        error.message === 'peer_offline' &&
        !control.signal.aborted &&
        !control.route
      ) {
        control.offline?.()
      }
      if (error instanceof Error && error.message === 'revoked' && !control.signal.aborted) {
        control.revoke()
      }
      throw error
    })
  if (control.signal.aborted) {
    throw new Error('closed')
  }
  const deadline = start + Math.min(30000, l.planExpiresAt - l.serverNow, l.expiresAt - l.serverNow)
  if (!Number.isFinite(deadline) || deadline <= performance.now()) {
    throw new Error('expired')
  }
  return { ticket: l.ticket, deadline }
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

import type { DesktopApi } from './desktop-api'
export type LeaseApi = Partial<Pick<DesktopApi, 'authority'>> &
  Pick<DesktopApi, 'userId' | 'publicKey' | 'sign' | 'current' | 'config'> & {
    call(action: 'lease', data: object, operationId?: string, signal?: AbortSignal): Promise<Lease>
  }
