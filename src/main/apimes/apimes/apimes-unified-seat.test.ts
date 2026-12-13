import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setApimesUpstreamTestMode } from '../../../shared/branding/apimes-fork-mode'

vi.mock('electron', () => ({ net: { fetch: vi.fn() } }))

import { setApimesUnifiedSeat, type ApimesUnifiedSeatDeps } from './apimes-unified-seat'

beforeEach(() => setApimesUpstreamTestMode(false))
afterEach(() => setApimesUpstreamTestMode(true))

function deps(
  status: number,
  body: unknown,
  key: string | null = 'sk-device'
): ApimesUnifiedSeatDeps & {
  calls: { url: string; init: RequestInit }[]
} {
  const calls: { url: string; init: RequestInit }[] = []
  return {
    calls,
    key: () => key,
    fetch: async (url, init) => {
      calls.push({ url, init })
      return { status, json: async () => body }
    }
  }
}

it('PUTs the switch with the device key to the APIMes cloud', async () => {
  const d = deps(200, { order_no: 'apm_1', unified_enabled: false })
  expect(await setApimesUnifiedSeat(d, 'apm_1', false)).toEqual({ ok: true, enabled: false })
  expect(d.calls[0].url).toBe('https://cloud.apimes.com/v1/app/token-plan/unified-seats/apm_1')
  expect(d.calls[0].init.method).toBe('PUT')
  expect(d.calls[0].init.headers).toMatchObject({ authorization: 'Bearer sk-device' })
  expect(JSON.parse(String(d.calls[0].init.body))).toEqual({ unified_enabled: false })
})

it('reports refusals, sign-out and network failures', async () => {
  expect(await setApimesUnifiedSeat(deps(404, { error: 'seat_not_found' }), 'apm_1', true)).toEqual(
    {
      ok: false,
      error: 'seat_not_found'
    }
  )
  expect(await setApimesUnifiedSeat(deps(502, null), 'apm_1', true)).toEqual({
    ok: false,
    error: 'http_502'
  })
  const signedOut = deps(200, {}, null)
  expect(await setApimesUnifiedSeat(signedOut, 'apm_1', true)).toEqual({
    ok: false,
    error: 'sign_in_required'
  })
  expect(signedOut.calls).toHaveLength(0)
  const offline: ApimesUnifiedSeatDeps = {
    key: () => 'sk',
    fetch: () => Promise.reject(new Error('offline'))
  }
  expect(await setApimesUnifiedSeat(offline, 'apm_1', true)).toEqual({
    ok: false,
    error: 'network'
  })
})
