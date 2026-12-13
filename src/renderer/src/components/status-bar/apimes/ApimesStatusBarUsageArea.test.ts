import { expect, it } from 'vitest'
import { APP_RAIL_WIDTH } from '@/components/app-rail/app-rail-layout'
import { apimesUsageAreaInset } from './ApimesStatusBarUsageArea'

it('starts the usage in the sidebar column, right of the app rail', () => {
  // 14px bar padding + 30px + 6px chip padding = the first icon 10px past the 40px rail.
  expect(apimesUsageAreaInset(APP_RAIL_WIDTH)).toBe(30)
  expect(14 + apimesUsageAreaInset(APP_RAIL_WIDTH) + 6).toBe(APP_RAIL_WIDTH + 10)
})

it('keeps clear of the rounded corner when the rail is off or auto-hidden', () => {
  expect(apimesUsageAreaInset(0)).toBe(8)
})
