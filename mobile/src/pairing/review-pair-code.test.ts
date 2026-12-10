import { describe, expect, it } from 'vitest'
import {
  APIMES_REVIEW_PAIR_REDEEM_URL,
  normalizeReviewPairCode,
  redeemReviewPairCode
} from './review-pair-code'

function fetchReturning(status: number, body: unknown, seen: { url?: string; body?: string } = {}) {
  const fake: typeof fetch = async (input, init) => {
    seen.url = String(input)
    seen.body = typeof init?.body === 'string' ? init.body : undefined
    return new Response(JSON.stringify(body), { status })
  }
  return fake
}

describe('review pairing codes', () => {
  it('normalizes pasted codes and rejects other text', () => {
    expect(normalizeReviewPairCode('apm-abcd-2345')).toBe('APM-ABCD-2345')
    expect(normalizeReviewPairCode(' APM ABCD 2345 ')).toBe('APM-ABCD-2345')
    expect(normalizeReviewPairCode('APMABCD2345')).toBe('APM-ABCD-2345')
    // 0, O, 1, I and L are not in the alphabet.
    expect(normalizeReviewPairCode('APM-ABCD-2340')).toBeNull()
    expect(normalizeReviewPairCode('APM-ABCD-234')).toBeNull()
    expect(normalizeReviewPairCode('apimes-studio://pair?code=abc')).toBeNull()
  })

  it('trades a code for a pairing link', async () => {
    const seen: { url?: string; body?: string } = {}
    const result = await redeemReviewPairCode('APM-ABCD-2345', {
      fetch: fetchReturning(200, { pairing_url: 'apimes-studio://pair?code=x' }, seen),
      appVersion: '0.0.1',
      platform: 'ios'
    })
    expect(result).toEqual({ ok: true, pairingUrl: 'apimes-studio://pair?code=x' })
    expect(seen.url).toBe(APIMES_REVIEW_PAIR_REDEEM_URL)
    expect(JSON.parse(seen.body ?? '{}')).toEqual({
      code: 'APM-ABCD-2345',
      app_version: '0.0.1',
      platform: 'ios'
    })
  })

  it('maps refusals and failures', async () => {
    const deps = (status: number, body: unknown = {}) => ({
      fetch: fetchReturning(status, body),
      appVersion: null,
      platform: 'android'
    })
    expect(await redeemReviewPairCode('APM-ABCD-2345', deps(404))).toEqual({
      ok: false,
      reason: 'invalid_code'
    })
    expect(await redeemReviewPairCode('APM-ABCD-2345', deps(503))).toEqual({
      ok: false,
      reason: 'host_unavailable'
    })
    expect(await redeemReviewPairCode('APM-ABCD-2345', deps(200, {}))).toEqual({
      ok: false,
      reason: 'failed'
    })
    const broken: typeof fetch = async () => {
      throw new Error('offline')
    }
    expect(
      await redeemReviewPairCode('APM-ABCD-2345', {
        fetch: broken,
        appVersion: null,
        platform: 'ios'
      })
    ).toEqual({ ok: false, reason: 'failed' })
  })
})
