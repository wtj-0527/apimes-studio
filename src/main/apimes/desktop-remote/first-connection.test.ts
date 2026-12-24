import { afterEach, expect, it, vi } from 'vitest'
import { FirstConnection } from './first-connection'
import { DesktopJoin } from '../../../shared/apimes/desktop-join'

afterEach(() => {
  vi.useRealTimers()
})
function setup(ready: number, reason = 'peer_offline') {
  vi.useFakeTimers()
  const control = new AbortController()
  const first = new FirstConnection(() => control.abort())
  const join = new DesktopJoin()
  const results: (string | undefined)[] = []
  let claims = 0
  const calls: number[] = []
  const start = () =>
    join.submit(
      'code',
      async (cmd) => {
        if (cmd.action === 'claim') {
          claims++
          return { enabled: true, claim: { id: 'fixture' }, environmentId: 'desk' }
        }
        first.stop()
        return { enabled: true, error: first.error }
      },
      async () => {
        try {
          await first.acquire(async () => {
            calls.push(performance.now())
            if (performance.now() < ready) {
              throw new Error(reason)
            }
            return 'ticket'
          }, control.signal)
          return true
        } catch {
          return false
        }
      },
      (e) => results.push(e)
    )
  return {
    start,
    results,
    calls,
    claims: () => claims,
    cancel: () => join.cancel(),
    sleep: () => first.stop()
  }
}
it.each([1000, 5000, 15000])(
  'waits through %i ms of host startup without claiming twice',
  async (ready) => {
    const s = setup(ready)
    const done = s.start()
    await s.start()
    await vi.advanceTimersByTimeAsync(ready)
    expect(s.results).toEqual([])
    await vi.advanceTimersByTimeAsync(35000 - ready)
    await done
    expect(s.results).toEqual([undefined])
    expect(s.claims()).toBe(1)
  }
)
it('bounds the first connection', async () => {
  const s = setup(Infinity)
  const done = s.start()
  await vi.advanceTimersByTimeAsync(34999)
  expect(s.results).toEqual([])
  await vi.advanceTimersByTimeAsync(1)
  await done
  expect(s.results).toEqual(['peer_offline'])
  expect(s.calls).toEqual([0, 2000, 6000, 14000, 30000])
})
it.each([
  'forbidden',
  'studio_plan_required',
  'desktop_account_limit',
  'invite_invalid',
  'expired',
  'revoked',
  'relay_daily_limit',
  'rate_limited'
])('reports %s immediately', async (reason) => {
  const s = setup(Infinity, reason)
  await s.start()
  expect(s.results).toEqual([reason])
  expect(s.calls).toEqual([0])
})
it.each(['cancel', 'sleep'] as const)('stops pending retries on %s', async (action) => {
  const s = setup(Infinity)
  const done = s.start()
  await vi.advanceTimersByTimeAsync(1000)
  s[action]()
  await vi.advanceTimersByTimeAsync(40000)
  await done
  expect(s.calls).toEqual([0])
  if (action === 'cancel') {
    expect(s.results).toEqual([])
  }
})
