import {
  AuthorizationUnavailable,
  authorizationBody,
  checkAuthorizationResponse,
  leaseBody,
  requestFailure
} from './desktop-authorization-response'
import { afterEach, expect, it, vi } from 'vitest'
import { newDesktopSessionId, sessionOffer, DesktopAuthorization } from './desktop-authorization'
import type { DesktopRoute } from '../../../shared/apimes/desktop-remote'

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})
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
  for (const body of ['null', '"ok"', '{"error":"revoked"}']) {
    await expect(authorizationBody(new Response(body))).rejects.toThrow('invalid_authorization')
  }
  expect(() => checkAuthorizationResponse(403, { error: 'forbidden' })).toThrow(
    'authorization_denied'
  )
})
const answers = [
  ['empty', 200, ''],
  ['cut short', 200, '{"changed":false,"serverNow":1'],
  ['refused', 403, '{"error":"forbidden"}']
] as const
it.each(
  answers.flatMap(([name, status, body]) =>
    (['watch', 'renew'] as const).flatMap((action) =>
      (['relay', 'direct'] as const).map((route) => [name, action, route, status, body] as const)
    )
  )
)('ends access on time after a %s %s answer on %s', async (name, only, route, status, body) => {
  const answer = await authorizationBody(new Response(body, { status })).catch((e: unknown) => e)
  vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] })
  let broken = false
  let holds = 0
  const ended: string[] = []
  const access = new DesktopAuthorization(
    {
      enabled: () => true,
      request: async (action, request, operationId) => {
        if (broken && action === only) {
          throw answer
        }
        const serverNow = Math.floor(performance.now())
        const until = { expiresAt: serverNow + 30000, offlineUntil: serverNow + 300000 }
        return action === 'watch'
          ? { changed: false, serverNow }
          : { ...request, ...until, operationId, serverNow, planExpiresAt: 900000, side: 'host' }
      }
    },
    'grant',
    'session',
    'host',
    () => route,
    (reason) => ended.push(reason)
  )
  access.onHold = () => holds++
  access.start()
  await vi.advanceTimersByTimeAsync(1)
  broken = true
  await vi.advanceTimersByTimeAsync(9998)
  if (name === 'refused') {
    expect([access.live, ended]).toEqual([false, ['authorization_denied']])
    return
  }
  await vi.advanceTimersByTimeAsync(20000)
  expect([access.online, holds, ended]).toEqual([true, 0, []])
  await vi.advanceTimersByTimeAsync(2)
  if (only === 'watch') {
    expect([access.online, holds, ended]).toEqual([true, 0, []])
  } else if (route === 'direct') {
    // An answer nobody can read must not start the offline allowance.
    expect([access.live, ended]).toEqual([false, ['authorization_expired']])
  } else {
    expect([access.live, access.holding, holds, ended]).toEqual([false, true, 1, []])
    broken = false
    await vi.advanceTimersByTimeAsync(6000)
    expect(access.online).toBe(true)
  }
  access.close()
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
type Backend = 'ok' | 'down' | 'unreadable' | 'hangs' | 'pending' | 'revoked' | 'disabled'
// The clock runs ahead of the timers, as it does while the event loop is busy.
function busyLoop(seed: number) {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  let state = seed
  const random = (below: number) => {
    state = (state * 1103515245 + 12345) % 2147483648
    return Math.floor((state / 2147483648) * below)
  }
  const clock = { now: 1000000, timers: 1000000 }
  vi.spyOn(performance, 'now').mockImplementation(() => clock.now)
  vi.spyOn(Math, 'random').mockImplementation(() => random(1000) / 1000)
  const run: { backend: Backend; ended: string } & Record<
    'online' | 'limit' | 'offline' | 'holds',
    number
  > = { backend: 'ok', online: 0, limit: Infinity, offline: 0, holds: 0, ended: '' }
  const access = new DesktopAuthorization(
    {
      enabled: () => true,
      async request(action, body, operationId, signal) {
        const started = clock.now
        // ast-grep-ignore: test-no-real-time-wait -- setTimeout is faked, so this advances the test clock.
        await new Promise((resolve) => setTimeout(resolve, 20 + random(200)))
        const mode = run.backend
        if (mode === 'revoked' || mode === 'disabled') {
          throw new Error(mode === 'revoked' ? 'revoked' : 'authorization_denied')
        }
        if (mode === 'down') {
          throw new AuthorizationUnavailable(random(3000))
        }
        if (mode === 'unreadable') {
          throw new AuthorizationUnavailable(0, false, true)
        }
        if (mode === 'hangs') {
          return new Promise<never>(() => {})
        }
        const serverNow = clock.now
        if (action === 'watch') {
          return { changed: false, serverNow }
        }
        if (mode === 'pending') {
          return { pending: true, serverNow }
        }
        if (!signal.aborted && !run.ended && clock.now < run.limit) {
          // The session counts from the moment it asked.
          run.online = started + 20000 + random(10001)
          run.offline = started + 300000
          run.limit = Math.min(run.offline, run.online + 90000)
        }
        const grant = {
          serverNow,
          expiresAt: serverNow + run.online - started,
          offlineUntil: serverNow + run.offline - started,
          planExpiresAt: serverNow + 9000000
        }
        return { ...body, operationId, side: 'host', ...grant }
      }
    },
    'grant',
    'session',
    'host',
    () => 'relay',
    (reason) => (run.ended = reason)
  )
  access.onHold = () => run.holds++
  const catchUp = async () => {
    const behind = clock.now - clock.timers
    clock.timers = clock.now
    await vi.advanceTimersByTimeAsync(behind)
  }
  const pass = async (ms: number) => {
    for (let left = ms; left > 0; left -= 100) {
      clock.now += Math.min(left, 100)
      await catchUp()
    }
  }
  return { access, run, clock, random, catchUp, pass }
}
it.each(['down', 'unreadable', 'hangs', 'pending'] as const)(
  'holds a relay session whose message comes before the expiry timer: %s',
  async (backend) => {
    const { access, run, clock, pass, catchUp } = busyLoop(1)
    access.start()
    await pass(300)
    run.backend = backend
    await pass(run.online - clock.now - 1)
    expect([access.online, access.holding, run.holds]).toEqual([true, false, 0])
    clock.now += 40
    // Reading the state in the middle of a send must not pause that send.
    expect([access.online, access.live, access.holding, run.holds]).toEqual([false, false, true, 0])
    access.settle()
    access.settle()
    expect([access.holding, run.holds, run.ended]).toEqual([true, 1, ''])
    await catchUp()
    expect(run.holds).toBe(1)
    await pass(89900)
    expect(access.holding).toBe(true)
    await pass(200)
    expect([access.holding, run.ended]).toEqual([false, 'authorization_expired'])
  }
)
it('holds after a stall past the expiry only when a renewal had already failed', async () => {
  for (const [ms, held] of [
    [9800, true],
    [8000, false]
  ] as const) {
    const { access, run, clock, pass } = busyLoop(1)
    access.start()
    await pass(300)
    run.backend = 'hangs'
    await pass(ms)
    clock.now = run.online + 40
    expect([access.holding, access.live]).toEqual([held, false])
    access.settle()
    expect(run.holds).toBe(held ? 1 : 0)
    access.close()
    vi.restoreAllMocks()
    vi.useRealTimers()
  }
})
it('keeps every limit whatever order expiry, answers, refusals, sleep and clock jumps come in', async () => {
  const seen = new Map<string, number>()
  const count = (what: string) => seen.set(what, (seen.get(what) ?? 0) + 1)
  for (let seed = 1; seed <= 400; seed++) {
    const { access, run, clock, random, catchUp, pass } = busyLoop(seed)
    access.start()
    await pass(300)
    let refused = ''
    let lost = false
    for (let step = 0; step < 60 && !run.ended; step++) {
      const label = `seed ${seed} step ${step} at ${clock.now} ${run.backend}`
      const action = random(20)
      if (action < 7) {
        const next: Backend[] = ['ok', 'ok', 'down', 'unreadable', 'hangs', 'pending']
        run.backend = refused ? run.backend : next[random(next.length)]!
      } else if (action === 7 && random(6) === 0 && !refused) {
        refused = random(2) ? 'revoked' : 'authorization_denied'
        run.backend = refused === 'revoked' ? 'revoked' : 'disabled'
      } else if (action === 8) {
        access.pause()
        expect([access.live, access.online], label).toEqual([false, false])
        const before = clock.now
        const slept = random(40000)
        const jump = random(10) ? 0 : random(2) ? -50000 : 95000
        clock.now += random(2) ? slept : 0
        await catchUp()
        lost ||= slept + jump < 0 || slept + jump >= 90000
        // Time asleep counts against both limits, even when the clock stood still.
        run.offline -= slept + jump - (clock.now - before)
        run.limit = Math.min(run.offline, clock.now + 90000 - slept - jump)
        access.wake(slept + jump)
        count('sleep')
      } else if (action < 14) {
        await pass(random(12000))
      } else {
        clock.now += random(2500)
      }
      const over = lost || clock.now >= run.limit
      if (!run.ended && !over) {
        const expired = clock.now >= run.online
        expect(access.live || access.holding, `alive ${label}`).toBe(true)
        expect(expired && (access.live || access.online), `expired ${label}`).toBe(false)
        const before = run.holds
        const due = expired && access.holding
        access.settle()
        expect(run.holds - before, label).toBeLessThanOrEqual(1)
        count(run.holds > before ? 'message first' : due ? 'held' : 'online')
      }
      await catchUp()
      if (clock.now >= run.limit + 3000) {
        expect(run.ended, `limit ${label}`).not.toBe('')
      }
      if (run.ended) {
        expect([access.live, access.online, access.holding], label).toEqual([false, false, false])
        count(run.ended)
        if (run.ended !== refused) {
          expect(lost || clock.now >= run.limit, `${run.ended} ${label}`).toBe(true)
        }
      }
    }
    // A refusal ends every session, held or not, by its next request.
    if (!run.ended && refused) {
      await pass(20000)
      expect(run.ended, `seed ${seed}`).not.toBe('')
    }
    access.close()
    vi.restoreAllMocks()
    vi.useRealTimers()
  }
  for (const what of ['message first', 'held', 'online', 'sleep', 'revoked']) {
    expect(seen.get(what), what).toBeGreaterThan(20)
  }
  expect(seen.get('authorization_expired')).toBeGreaterThan(20)
})
it('binds first registration to the server millisecond and excludes legacy session IDs', () => {
  const value = newDesktopSessionId(0x019b12345678)
  expect(value).toMatch(/^019b1234-5678-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  expect(sessionOffer(value)).toBe(value)
  expect(sessionOffer(value.replace('-7', '-4'))).toBeUndefined()
  expect(newDesktopSessionId(0x019b12345678)).not.toBe(value)
})
