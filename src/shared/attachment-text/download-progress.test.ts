import { describe, expect, it } from 'vitest'
import {
  createDownloadMeter,
  createDownloadReadout,
  formatDownloadAmount,
  formatDownloadSpeed
} from './download-progress'

describe('createDownloadMeter', () => {
  it('reports the recent speed, so a stalled save reads 0 instead of its old average', () => {
    let now = 0
    const meter = createDownloadMeter(() => now)
    const MB = 1024 * 1024
    meter(0, 10 * MB)
    now = 1000
    expect(meter(4 * MB, 10 * MB)).toMatchObject({ percent: 40, speed: 4 * MB })
    // Nothing arrives for three seconds: the window drops the fast samples.
    now = 2500
    meter(4 * MB, 10 * MB)
    now = 4000
    expect(meter(4 * MB, 10 * MB)).toMatchObject({ bytes: 4 * MB, percent: 40, speed: 0 })
  })
})

describe('createDownloadReadout', () => {
  it('paints at most every 250 ms, always the last reading, and holds a speed for a second', () => {
    let now = 0
    const readout = createDownloadReadout(() => now)
    const KB = 1024
    expect(readout(0, 1000 * KB)).toMatchObject({ speed: 0 })
    now = 100
    expect(readout(100 * KB, 1000 * KB)).toBeNull()
    now = 300
    // Painted, but the speed shown at 0 ms still holds.
    expect(readout(300 * KB, 1000 * KB)).toMatchObject({ bytes: 300 * KB, speed: 0 })
    now = 1000
    expect(readout(900 * KB, 1000 * KB)?.speed).toBe(900 * KB)
    now = 1010
    expect(readout(1000 * KB, 1000 * KB)).toMatchObject({ percent: 100, speed: 900 * KB })
  })
})

describe('download figures', () => {
  it('keep one unit and precision from the first byte to the last', () => {
    const MB = 1024 * 1024
    const widths = [0, 0.004 * MB, 9.99 * MB, 10 * MB, 36 * MB].map((bytes) => {
      const amount = formatDownloadAmount(bytes, 36 * MB)
      expect(amount.total).toBe('36.0 MB')
      return amount.bytes.length
    })
    expect(widths).toEqual([3, 3, 4, 4, 4])
    expect(formatDownloadAmount(512, 900)).toEqual({ bytes: '512', total: '900 B' })
    expect(formatDownloadSpeed(300)).toBe('0.3 KB')
    expect(formatDownloadSpeed(3.25 * MB)).toBe('3.3 MB')
  })
})
