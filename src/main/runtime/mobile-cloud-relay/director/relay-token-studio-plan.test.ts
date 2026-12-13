// APIMes fork layer: APIMes refuses relay tokens without a Studio subscription (402
// studio_plan_required) or over the day's relay traffic (402 relay_daily_limit).
import { describe, expect, it } from 'vitest'
import { relayUnavailableReasonFor } from '../authentication/relay-readiness'
import {
  RelayHttpError,
  exchangeRelayAuthorization,
  shouldRetryRelayConnectionError
} from './relay-http-client'

const keypair = {
  publicKey: new Uint8Array(32).fill(7),
  secretKey: new Uint8Array(32),
  publicKeyB64: Buffer.from(new Uint8Array(32).fill(7)).toString('base64')
}

async function refusal(status: number, body: string): Promise<RelayHttpError> {
  const fetch: typeof globalThis.fetch = async () =>
    new Response(body, { status, headers: { 'content-type': 'application/json' } })
  const error = await exchangeRelayAuthorization({
    endpoint: 'https://cloud.apimes.test/v1/desktop/auth/relay-token',
    accessToken: 'access',
    keypair,
    fetch
  }).catch((e: unknown) => e)
  if (!(error instanceof RelayHttpError)) {
    throw new Error(`expected a RelayHttpError, got ${String(error)}`)
  }
  return error
}

describe('relay token refused by the Studio subscription', () => {
  it('reads the reason of a 402 and does not retry it', async () => {
    const needsPlan = await refusal(402, '{"error":"studio_plan_required"}')
    expect(needsPlan.serverCode).toBe('studio_plan_required')
    expect(relayUnavailableReasonFor(needsPlan)).toBe('not_entitled')
    expect(shouldRetryRelayConnectionError(needsPlan)).toBe(false)

    const capped = await refusal(402, '{"error":"relay_daily_limit"}')
    expect(relayUnavailableReasonFor(capped)).toBe('daily_limit')
    expect(shouldRetryRelayConnectionError(capped)).toBe(false)
  })

  it('treats an unreadable 402 as no subscription and leaves other statuses alone', async () => {
    const odd = await refusal(402, 'not json')
    expect(odd.serverCode).toBeNull()
    expect(relayUnavailableReasonFor(odd)).toBe('not_entitled')

    const busy = await refusal(503, '{"error":"relay_unavailable"}')
    expect(busy.serverCode).toBeNull()
    expect(relayUnavailableReasonFor(busy)).toBe('director_token_exchange_503')
    expect(shouldRetryRelayConnectionError(busy)).toBe(true)
  })
})
