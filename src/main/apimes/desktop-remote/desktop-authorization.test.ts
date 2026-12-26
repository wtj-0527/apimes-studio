import { authorizationBody, leaseBody, requestFailure } from './desktop-authorization-response'
import { afterEach, expect, it, vi } from 'vitest'
import {
  newDesktopSessionId,
  sessionOffer,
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
it.each([
  [429, '{"code":"RATE_LIMITED"}'],
  [502, '<html>'],
  [504, ''],
  [503, '{"error":"forbidden"}'],
  [403, '<html>'],
  [403, '{"error":"relay_unavailable"}']
] as const)('handles gateway %i without accepting a grant', async (status, body) => {
  await expect(
    authorizationBody(new Response(body, { status, headers: { 'Retry-After': '120' } }))
  ).rejects.toMatchObject({ retryMs: 120000, uncertain: status === 403 })
})
it.each([200, 401, 410])('retries a %i answer that breaks off', async (status) => {
  const broken = () =>
    new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"error":"revoked"'))
          controller.error(new Error('net::ERR_CONTENT_LENGTH_MISMATCH'))
        }
      }),
      { status }
    )
  for (const read of [authorizationBody, leaseBody]) {
    await expect(read(broken())).rejects.toMatchObject({
      message: 'authorization_unavailable',
      uncertain: false
    })
  }
})
// Messages recorded from session.fetch in Electron.
it.each<[Error, boolean]>([
  [new Error('net::ERR_TUNNEL_CONNECTION_FAILED'), true],
  [new Error('net::ERR_SOCKS_CONNECTION_FAILED'), true],
  [new Error('net::ERR_EMPTY_RESPONSE'), true],
  [new Error('net::ERR_HTTP2_PROTOCOL_ERROR'), true],
  [new TypeError('fetch failed'), true],
  [new Error("Attempted to redirect, but redirect policy was 'error'"), false],
  [new TypeError('Cannot convert argument to a ByteString'), false]
])('treats %s as temporary: %s', (error, temporary) => {
  expect(requestFailure(error) instanceof AuthorizationUnavailable).toBe(temporary)
})
it('rejects malformed successes and matching denials', async () => {
  await expect(authorizationBody(new Response(''))).rejects.toThrow('invalid_authorization')
  expect(() => checkAuthorizationResponse(403, { error: 'forbidden' })).toThrow(
    'authorization_denied'
  )
})
it('waits for the other device without moving the original joint deadline', async () => {
  const { state, access } = fixture('direct', 45000)
  access.start()
  await vi.advanceTimersByTimeAsync(100)
  state.pending = true
  await vi.advanceTimersByTimeAsync(30000)
  expect(access.online).toBe(false)
  expect(access.live).toBe(true)
  await vi.advanceTimersByTimeAsync(14900)
  expect(access.live).toBe(false)
})

function joint(offlineSeconds = 300, planExpiresAt = 900000) {
  vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] })
  const proof = { host: 0, device: 0 }
  const state = { offline: '', revoked: false, pending: 0 }
  function endpoint(side: 'host' | 'device') {
    const access = new DesktopAuthorization(
      {
        enabled: () => true,
        async request(action, body, operationId) {
          if (state.offline === side) {
            throw new AuthorizationUnavailable()
          }
          if (state.revoked) {
            throw new Error('revoked')
          }
          const serverNow = Math.floor(performance.now())
          if (action === 'watch') {
            return { serverNow, changed: false }
          }
          proof[side] = serverNow
          const earlier = Math.min(proof.host, proof.device)
          if (earlier + 30000 - serverNow < 15000) {
            state.pending++
            return { pending: true, serverNow }
          }
          const expiresAt = Math.min(earlier + 30000, planExpiresAt)
          const offlineUntil = Math.min(earlier + (offlineSeconds || 30) * 1000, planExpiresAt)
          return { ...body, operationId, side, serverNow, expiresAt, offlineUntil, planExpiresAt }
        }
      },
      'grant',
      'session',
      side,
      () => 'direct',
      () => {}
    )
    access.start()
    return access
  }
  return { host: endpoint('host'), device: endpoint('device'), state }
}
it.each(['host', 'device'] as const)(
  'survives one-sided HTTPS loss on %s without refreshing the joint grant',
  async (side) => {
    for (const duration of [20000, 60000, 300000]) {
      const { state, host, device } = joint()
      await vi.advanceTimersByTimeAsync(1)
      state.offline = side
      await vi.advanceTimersByTimeAsync(duration - 1)
      if (duration > 30000) {
        expect(state.pending).toBeGreaterThan(0)
      }
      expect(state.pending).toBeLessThan(70)
      for (const access of [host, device]) {
        expect(access.live).toBe(duration < 300000)
        expect(access.online).toBe(duration < 30000)
      }
      state.offline = ''
      await vi.advanceTimersByTimeAsync(11000)
      for (const access of [host, device]) {
        expect(access.online).toBe(duration < 300000)
        access.close()
      }
      vi.useRealTimers()
    }
  }
)
it.each([
  [0, 900000, 30000],
  [300, 14000, 14000]
])('respects grace %i and subscription %i', async (grace, plan, end) => {
  const { host, device, state } = joint(grace, plan)
  await vi.advanceTimersByTimeAsync(1)
  state.offline = 'device'
  await vi.advanceTimersByTimeAsync(end - 2)
  expect(host.live && device.live).toBe(true)
  await vi.advanceTimersByTimeAsync(1)
  expect(host.live || device.live).toBe(false)
})
it('honors revocation while waiting for the other proof', async () => {
  const { host, state, device } = joint()
  await vi.advanceTimersByTimeAsync(1)
  state.offline = 'device'
  await vi.advanceTimersByTimeAsync(35000)
  expect(host.live).toBe(true)
  state.revoked = true
  await vi.advanceTimersByTimeAsync(250)
  expect(host.live).toBe(false)
  device.close()
})
it.each(['host', 'device'] as const)(
  'bounds the %s renewal cycle including a stalled request inside the early warning window',
  async (side) => {
    vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] })
    let requests = 0
    let aborted = false
    const access = new DesktopAuthorization(
      {
        enabled: () => true,
        async request(action, body, operationId, signal) {
          if (action === 'watch') {
            return { serverNow: 0, changed: false }
          }
          if (requests++ === 0) {
            // ast-grep-ignore: test-no-real-time-wait -- setTimeout is faked, so this advances the test clock.
            await new Promise((resolve) => setTimeout(resolve, 3900))
            return {
              ...body,
              operationId,
              side,
              serverNow: 0,
              expiresAt: 30000,
              planExpiresAt: 900000,
              offlineUntil: 300000
            }
          }
          signal.addEventListener('abort', () => {
            aborted = true
          })
          return new Promise<never>(() => {})
        }
      },
      'grant',
      'session',
      side,
      () => 'peer',
      () => {}
    )
    access.start()
    await vi.advanceTimersByTimeAsync(14999)
    expect(aborted).toBe(true)
    access.close()
  }
)
it.each(['recover', 'revoked', 'pending'])(
  'fences late renew responses after watch interception: %s',
  async (mode) => {
    vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] })
    const late = Promise.withResolvers<void>()
    let count = 0,
      blocked = 0
    const access = new DesktopAuthorization(
      {
        enabled: () => true,
        blockedWatch: () => blocked++,
        request: async (action, body, operationId) => {
          const serverNow = Math.floor(performance.now())
          if (action === 'watch') {
            if (serverNow < 10000) {
              return { serverNow, changed: false }
            }
            if (mode === 'revoked' && serverNow >= 11000) {
              throw new Error('revoked')
            }
            throw new AuthorizationUnavailable(0, true)
          }
          count++
          if (count === 2) {
            await late.promise
          }
          if (count > 2 && mode === 'pending') {
            return { serverNow, pending: true }
          }
          return {
            ...body,
            operationId,
            side: 'host',
            serverNow,
            expiresAt: serverNow + 30000,
            offlineUntil: serverNow + 300000,
            planExpiresAt: 900000
          }
        }
      },
      'grant',
      'session',
      'host',
      () => 'direct',
      () => {}
    )
    access.start()
    await vi.advanceTimersByTimeAsync(12000)
    expect(access.online).toBe(false)
    late.resolve()
    await vi.advanceTimersByTimeAsync(18001)
    expect(blocked).toBe(1)
    expect(access.live).toBe(mode === 'recover')
    access.close()
  }
)
it('detects revocation within 14.5s when watch is blocked and renew is reachable', async () => {
  vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] })
  const access = new DesktopAuthorization(
    {
      enabled: () => true,
      request: async (action, body, operationId) => {
        if (action === 'watch') {
          throw new AuthorizationUnavailable(0, true)
        }
        if (performance.now() > 0) {
          // ast-grep-ignore: test-no-real-time-wait -- setTimeout is faked, so this advances the test clock.
          await new Promise((resolve) => setTimeout(resolve, 3999))
          throw new Error('revoked')
        }
        return {
          ...body,
          operationId,
          side: 'device',
          serverNow: 0,
          expiresAt: 30000,
          offlineUntil: 300000,
          planExpiresAt: 900000
        }
      }
    },
    'grant',
    'session',
    'device',
    () => 'peer',
    () => {}
  )
  access.start()
  await vi.advanceTimersByTimeAsync(14498)
  expect(access.live).toBe(true)
  await vi.advanceTimersByTimeAsync(2)
  expect(access.live).toBe(false)
})
it('freezes relay work without lending a single offline second to forwarding', async () => {
  const { access, state } = fixture('relay', 300000)
  let paused = 0
  access.onHold = () => {
    paused++
  }
  access.start()
  await vi.advanceTimersByTimeAsync(1)
  state.outage = true
  await vi.advanceTimersByTimeAsync(60000)
  expect(paused).toBe(1)
  expect(access.holding).toBe(true)
  expect(access.live || access.online).toBe(false)
  state.outage = false
  await vi.advanceTimersByTimeAsync(6000)
  expect(access.online).toBe(true)
  access.close()
})
it.each([20000, 60000, 90000, -1])(
  'requires new joint proof after sleep of %i ms',
  async (elapsed) => {
    const { access, state } = fixture('direct', 300000)
    access.start()
    await vi.advanceTimersByTimeAsync(1)
    access.pause()
    expect(access.live).toBe(false)
    state.pending = true
    access.wake(elapsed)
    await vi.advanceTimersByTimeAsync(1)
    expect(access.live || access.online).toBe(false)
    state.pending = false
    await vi.advanceTimersByTimeAsync(6000)
    expect(access.online).toBe(elapsed >= 0 && elapsed < 90000)
    access.close()
  }
)
it('binds first registration to the server millisecond and excludes legacy session IDs', () => {
  const value = newDesktopSessionId(0x019b12345678)
  expect(value).toMatch(/^019b1234-5678-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  expect(sessionOffer(value)).toBe(value)
  expect(sessionOffer(value.replace('-7', '-4'))).toBeUndefined()
  expect(newDesktopSessionId(0x019b12345678)).not.toBe(value)
})
