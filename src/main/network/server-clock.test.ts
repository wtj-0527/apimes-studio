import { expect, it, vi } from 'vitest'
import { publishSystemResume, publishSystemSuspend } from '../power/system-power-lifecycle'
import { getMainHttpClient } from './http-client'
import { ensureServerClock, resetServerClockForTests, serverNow } from './server-clock'

it('uses only fresh independent time across wall clock changes and wake', async () => {
  const wall = vi.spyOn(Date, 'now').mockReturnValue(1700086400000)
  const tick = vi.spyOn(performance, 'now').mockReturnValue(100)
  const date = 'Tue, 14 Nov 2023 22:13:20 GMT'
  const probe = vi
    .spyOn(getMainHttpClient(), 'fetch')
    .mockRejectedValue(new Error('unexpected request'))
  const sync = () => ensureServerClock('https://cloud.apimes.com')
  try {
    const cached: Record<string, string>[] = [
      { Age: '0' },
      { 'X-Cache': 'HIT' },
      { 'CF-Cache-Status': 'STALE' }
    ]
    for (const headers of cached) {
      probe.mockResolvedValueOnce(new Response(null, { headers: { date, ...headers } }))
      await sync()
      expect(serverNow()).toBe(1700086400000)
      tick.mockReturnValue(performance.now() + 11000)
    }
    probe.mockRejectedValueOnce(new Error('offline'))
    await sync()
    expect(serverNow()).toBe(1700086400000)
    tick.mockReturnValue(45000)
    probe.mockImplementationOnce(async () => {
      tick.mockReturnValue(49000)
      return new Response(null, { headers: { date } })
    })
    await sync()
    expect(serverNow()).toBe(1700086400000)
    tick.mockReturnValue(60000)
    probe.mockImplementationOnce(async () => {
      tick.mockReturnValue(60200)
      return new Response(null, { headers: { date } })
    })
    await sync()
    wall.mockReturnValue(1699913600000)
    tick.mockReturnValue(61200)
    expect(serverNow()).toBe(1700000001600)
    publishSystemSuspend()
    probe.mockResolvedValueOnce(
      new Response(null, { headers: { date: 'Tue, 14 Nov 2023 23:13:20 GMT' } })
    )
    publishSystemResume()
    await sync()
    expect(serverNow()).toBe(1700003600500)
  } finally {
    resetServerClockForTests()
    vi.restoreAllMocks()
  }
})
