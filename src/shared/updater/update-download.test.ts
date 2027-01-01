import { it, expect } from 'vitest'
import { createUpdateMeter } from './update-download'

it('tells older clients the speed of new bytes after a resume, then a stall', () => {
  let now = 0
  const meter = createUpdateMeter(() => now)
  const sample = (transferred: number, total = 100000) => meter({ transferred, total })
  expect(sample(50000).bytesPerSecond).toBeUndefined()
  now = 1000
  expect(sample(50500)).toEqual({ transferred: 50500, total: 100000, bytesPerSecond: 500 })
  now = 2500
  sample(50500)
  now = 4000
  expect(sample(50500).bytesPerSecond).toBe(0)
  expect(sample(100, 2000).bytesPerSecond).toBeUndefined()
})
