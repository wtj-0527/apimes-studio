import { it, expect } from 'vitest'
import { createUpdateMeter, downloadText, remainingMinutes } from './update-download'

it('measures new bytes after resume, holds the rate, then reports a stall', () => {
  let now = 0
  const meter = createUpdateMeter(() => now)
  const sample = (transferred: number, total = 100000) => meter({ transferred, total })
  expect(sample(50000).transferred).toBe(50000)
  now = 1000
  const progress = sample(50500)
  expect(progress.bytesPerSecond).toBe(500)
  expect(remainingMinutes(progress)).toBe(1)
  now = 1500
  expect(sample(52000).bytesPerSecond).toBe(500)
  now = 3001
  const stalled = sample(52000)
  expect(stalled.bytesPerSecond).toBe(0)
  expect(remainingMinutes(stalled)).toBeNull()
  expect(downloadText(stalled, null, 'en', () => '').detail).toBe('0 KB/s')
  expect(sample(100, 2000).bytesPerSecond).toBeUndefined()
})

it('hides incomplete estimates and clears speed during verification', () => {
  const download = { transferred: 1024, bytesPerSecond: 1024 }
  expect(remainingMinutes(download)).toBeNull()
  expect(remainingMinutes({ ...download, total: 2048 })).toBe(0)
  expect(remainingMinutes({ ...download, total: 1024 })).toBeNull()
  expect(downloadText({ ...download, total: 1024 }, null, 'en', () => '').detail).toBe('')
  expect(downloadText({}, null, 'en', () => '').detail).toBe('')
})
