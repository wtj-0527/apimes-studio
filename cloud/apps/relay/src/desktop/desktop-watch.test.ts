import { afterEach, expect, it, vi } from 'vitest'
import { DesktopReportError } from './desktop-report.js'
import { desktopWatcher } from './desktop-watch.js'

afterEach(() => vi.useRealTimers())

// No session can be revoked until the watch asks again.
it('asks again within 30 seconds however long the watch service wants', async () => {
  vi.useFakeTimers()
  const post = vi.fn(async () => {
    throw new DesktopReportError('rate_limited', false, 429, 3600000)
  })
  const watcher = desktopWatcher(post, new Map([['grant', {}]]), () => {})
  void watcher.watch()
  await vi.advanceTimersByTimeAsync(29000)
  expect(post).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1100)
  expect(post).toHaveBeenCalledTimes(2)
  watcher.stop()
})
