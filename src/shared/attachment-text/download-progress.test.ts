import { describe, expect, it } from 'vitest'
import { createDownloadMeter } from './download-progress'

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
