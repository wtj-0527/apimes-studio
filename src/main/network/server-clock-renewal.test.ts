import { expect, it, vi } from 'vitest'
import { publishSystemResume, publishSystemSuspend } from '../power/system-power-lifecycle'
import { relayRenewalDelayMs } from '../runtime/mobile-cloud-relay/session-lifecycle/relay-renewal-jitter'
import { RelayWallClockTimer } from '../runtime/mobile-cloud-relay/session-lifecycle/relay-wall-clock-timer'
import { getMainHttpClient } from './http-client'
import { ensureServerClock, resetServerClockForTests, serverNow } from './server-clock'

const start = 1_700_000_000_500
const origin = 'https://relay.apimes.com'
function response(time: number) {
  return new Response(null, { headers: { date: new Date(time).toUTCString() } })
}

it.each([-3_636_000, 3_636_000])(
  'preserves relay deadlines offline and across wake with %i ms skew',
  async (skew) => {
    vi.useFakeTimers({ now: start + skew })
    const probe = vi.spyOn(getMainHttpClient(), 'fetch').mockRejectedValue(new Error('offline'))
    const timer = new RelayWallClockTimer()
    try {
      probe.mockResolvedValueOnce(response(start))
      publishSystemResume()
      await ensureServerClock(origin)
      for (const elapsed of [31 * 60_000, 3 * 3600_000]) {
        await vi.advanceTimersByTimeAsync(elapsed - performance.now())
        const now = start + elapsed
        expect(serverNow()).toBe(now)
        const due = relayRenewalDelayMs(now + 200_000, serverNow(), () => 1)
        expect(due).toBe(110_000)
        const renewals: number[] = []
        timer.schedule(due, () => renewals.push(serverNow()))
        await vi.advanceTimersByTimeAsync(110_000)
        expect(renewals).toEqual([now + 110_000])
      }
      const beforeSleep = serverNow()
      const fired: number[] = []
      timer.schedule(120_000, () => fired.push(serverNow()))
      publishSystemSuspend()
      vi.setSystemTime(beforeSleep + 60_000 + skew)
      publishSystemResume()
      await ensureServerClock(origin)
      expect(serverNow()).toBe(beforeSleep + 60_000)
      probe.mockResolvedValueOnce(response(beforeSleep + 75_000))
      await vi.advanceTimersByTimeAsync(10_000)
      expect(serverNow()).toBe(beforeSleep + 75_000)
      publishSystemSuspend()
      vi.setSystemTime(beforeSleep + 100_000)
      probe.mockResolvedValueOnce(response(beforeSleep + 100_000))
      publishSystemResume()
      await vi.advanceTimersByTimeAsync(30_000)
      expect(fired).toEqual([beforeSleep + 120_000])
    } finally {
      timer.cancel()
      resetServerClockForTests()
      vi.restoreAllMocks()
      vi.useRealTimers()
    }
  }
)
