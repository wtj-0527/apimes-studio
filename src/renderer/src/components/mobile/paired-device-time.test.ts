import { describe, expect, it } from 'vitest'
import { formatPairedAt } from './paired-device-time'

describe('formatPairedAt', () => {
  it('shows the date and the time to the second, on a 24-hour clock', () => {
    const at = new Date(2026, 11, 10, 21, 7, 33).getTime()
    expect(formatPairedAt(at, 'zh-CN')).toBe('2026/12/10 21:07:33')
    expect(formatPairedAt(at, 'en-US')).toBe('12/10/2026, 21:07:33')
  })
})
