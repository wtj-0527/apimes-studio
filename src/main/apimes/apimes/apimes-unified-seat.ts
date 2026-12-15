// APIMes fork layer: switch one Token Plan seat on or off for the APIMes unified key (APIMes module
// tokenplan/studioapp, PUT cloud.apimes.com/v1/app/token-plan/unified-seats/:order_no with this
// device's key). A seat switched off is skipped by the unified key; the plan itself keeps running.
import { apimesCloud } from '../../../shared/branding/apimes-cloud'
import { getMainHttpClient } from '../../network/http-client'
import type { ApimesUnifiedSeatResult } from '../../../shared/apimes/apimes/apimes-agent-routing'

const TIMEOUT_MS = 15_000

export type ApimesUnifiedSeatDeps = {
  key: () => string | null
  fetch: (
    url: string,
    init: RequestInit
  ) => Promise<{ status: number; json: () => Promise<unknown> }>
}

export async function setApimesUnifiedSeat(
  deps: ApimesUnifiedSeatDeps,
  orderNo: string,
  enabled: boolean
): Promise<ApimesUnifiedSeatResult> {
  const key = deps.key()
  if (!key) {
    return { ok: false, error: 'sign_in_required' }
  }
  const url = `${apimesCloud().accountApiBaseUrl}/v1/app/token-plan/unified-seats/${encodeURIComponent(orderNo)}`
  try {
    const response = await deps.fetch(url, {
      method: 'PUT',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ unified_enabled: enabled }),
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })
    const body = await response.json().catch(() => null)
    if (response.status >= 200 && response.status < 300) {
      const on =
        typeof body === 'object' && body !== null && 'unified_enabled' in body
          ? body.unified_enabled === true
          : enabled
      return { ok: true, enabled: on }
    }
    const error =
      typeof body === 'object' && body !== null && 'error' in body && typeof body.error === 'string'
        ? body.error
        : `http_${response.status}`
    return { ok: false, error }
  } catch {
    return { ok: false, error: 'network' }
  }
}

export const netUnifiedSeatFetch: ApimesUnifiedSeatDeps['fetch'] = (url, init) =>
  getMainHttpClient().fetch(url, init)
