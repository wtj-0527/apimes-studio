// APIMes fork layer: review pairing codes. An APIMes admin hands app reviewers a long-lived short
// code (APM-XXXX-XXXX). Pasted here, APIMes trades it for a fresh one-time pairing link from the
// review desktop; the link then pairs exactly as a scanned QR does. APIMes logs each use and can
// reset, disable or revoke the code at any time.

export const APIMES_REVIEW_PAIR_REDEEM_URL =
  'https://www.apimes.com/api/v1/studio-cloud/v1/review-pair/redeem'

const REQUEST_TIMEOUT_MS = 15_000
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'

/** The code in its canonical APM-XXXX-XXXX form, or null when the input is not one. */
export function normalizeReviewPairCode(input: string): string | null {
  const compact = input.toUpperCase().replace(/[^A-Z0-9]/g, '')
  if (compact.length !== 11 || !compact.startsWith('APM')) {
    return null
  }
  const body = compact.slice(3)
  if (![...body].every((ch) => ALPHABET.includes(ch))) {
    return null
  }
  return `APM-${body.slice(0, 4)}-${body.slice(4)}`
}

export type ReviewPairRedeemResult =
  | { ok: true; pairingUrl: string }
  | { ok: false; reason: 'invalid_code' | 'host_unavailable' | 'failed' }

export type ReviewPairRedeemDeps = {
  fetch: typeof fetch
  appVersion: string | null
  platform: string
}

function pairingUrlOf(body: unknown): string | null {
  if (typeof body !== 'object' || body === null) {
    return null
  }
  const entry = Object.entries(body).find(([key]) => key === 'pairing_url')
  return typeof entry?.[1] === 'string' ? entry[1] : null
}

/** Trades a review code for a one-time pairing link. Never throws. */
export async function redeemReviewPairCode(
  code: string,
  deps: ReviewPairRedeemDeps
): Promise<ReviewPairRedeemResult> {
  try {
    const response = await deps.fetch(APIMES_REVIEW_PAIR_REDEEM_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        code,
        app_version: deps.appVersion ?? '',
        platform: deps.platform
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    })
    if (response.status === 404) {
      return { ok: false, reason: 'invalid_code' }
    }
    if (response.status === 503) {
      return { ok: false, reason: 'host_unavailable' }
    }
    if (!response.ok) {
      return { ok: false, reason: 'failed' }
    }
    const pairingUrl = pairingUrlOf(await response.json())
    return pairingUrl ? { ok: true, pairingUrl } : { ok: false, reason: 'failed' }
  } catch {
    return { ok: false, reason: 'failed' }
  }
}
