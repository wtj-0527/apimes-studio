import { afterEach, expect, it, vi } from 'vitest'
import {
  DesktopAuthorization,
  AuthorizationUnavailable,
  checkAuthorizationResponse
} from './desktop-authorization'
import type { DesktopRoute } from '../../../shared/apimes/desktop-remote'

afterEach(() => vi.useRealTimers())
function fixture(route: DesktopRoute, offlineUntil?: number, planExpiresAt = 900000) {
  vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] })
  const state = { outage: false, pending: false, denied: false }
  const access = new DesktopAuthorization(
    {
      enabled: () => true,
      request: async (action, body, operationId) => {
        if (state.denied) {
          throw new Error('revoked')
        }
        if (state.outage) {
          throw new AuthorizationUnavailable()
        }
        const serverNow = Math.floor(performance.now())
        if (action === 'watch') {
          return { changed: false, serverNow }
        }
        if (state.pending) {
          return { pending: true, serverNow }
        }
        return {
          ...body,
          operationId,
          serverNow,
          expiresAt: serverNow + 30000,
          planExpiresAt,
          offlineUntil,
          side: 'host'
        }
      }
    },
    'grant',
    'session',
    'host',
    () => route,
    () => {}
  )
  return { access, state }
}
it.each([
  ['direct', 900000, 900000, 300000],
  ['peer', 300000, 55000, 55000],
  ['relay', 300000, 900000, 30000],
  ['direct', undefined, 900000, 30000],
  ['peer', 50000, 900000, 50000]
] as const)('limits offline use on %s to the original grant', async (route, offline, plan, end) => {
  const { state, access } = fixture(route, offline, plan)
  access.start()
  await vi.advanceTimersByTimeAsync(100)
  state.outage = true
  await vi.advanceTimersByTimeAsync(end - 101)
  expect(access.live).toBe(true)
  await vi.advanceTimersByTimeAsync(1)
  expect(access.live).toBe(false)
})
it('cannot use pending or watch responses to extend a session', async () => {
  const { state, access } = fixture('direct', 300000)
  state.pending = true
  access.start()
  await vi.advanceTimersByTimeAsync(30000)
  state.pending = false
  await vi.advanceTimersByTimeAsync(2000)
  expect(access.live).toBe(false)
})
it('ends a still valid session on watch refusal', async () => {
  const { state, access } = fixture('peer', 300000)
  access.start()
  await vi.advanceTimersByTimeAsync(200)
  expect(access.online).toBe(true)
  state.denied = true
  await vi.advanceTimersByTimeAsync(100)
  expect(access.live).toBe(false)
})
it('never treats ambiguous API errors as temporary authorization', () => {
  expect(() => checkAuthorizationResponse(403, { error: 'relay_unavailable' })).toThrow(
    'authorization_denied'
  )
  expect(() => checkAuthorizationResponse(503, { error: 'forbidden' })).toThrow(
    'authorization_denied'
  )
  expect(() => checkAuthorizationResponse(503, { error: 'relay_unavailable' })).toThrow(
    AuthorizationUnavailable
  )
})
