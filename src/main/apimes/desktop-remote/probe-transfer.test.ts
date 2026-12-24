import { it, expect, vi } from 'vitest'
import { measureTransfer } from './probe-transfer'

it.each([
  { route: 'relay', mbps: 6, latency: 200, window: 8, limit: 64 },
  { route: 'peer', mbps: 100, latency: 200, window: 128, limit: 1024 },
  { route: 'peer', mbps: 20, latency: 80, window: 128, limit: 1024 }
] as const)(
  'measures $mbps Mbps over $route at $latency ms without serializing round trips',
  async ({ route, mbps, latency, window, limit }) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    try {
      let nextFree = 0
      let active = 0
      let peak = 0
      let issued = 0
      const read = (large: boolean) =>
        new Promise<void>((resolve) => {
          const now = performance.now()
          const arrival = now + latency
          // Replies traverse one bandwidth-limited link after the propagation delay.
          nextFree = Math.max(arrival, nextFree) + (large ? (32768 * 8) / (1000 * mbps) : 0)
          active++
          if (large) {
            issued++
          }
          peak = Math.max(active, peak)
          setTimeout(
            () => {
              active--
              resolve()
            },
            Math.ceil(nextFree - now)
          )
        })
      const result = measureTransfer(route, read, new AbortController().signal)
      await vi.advanceTimersByTimeAsync(5 * latency + 5000)
      const measured = await result
      expect(measured.ms).toBe(latency)
      expect(Math.abs(measured.mbps - mbps) / mbps).toBeLessThan(0.05)
      expect(peak).toBe(window)
      expect(issued).toBeLessThanOrEqual(limit)
      if (mbps === 20) {
        expect(issued).toBeLessThan(limit)
      }
    } finally {
      vi.useRealTimers()
    }
  }
)
