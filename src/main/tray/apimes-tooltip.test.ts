import { it, expect } from 'vitest'
import { setApimesUpstreamTestMode } from '../../shared/branding/apimes-fork-mode'
import { baseTooltip } from './base-tooltip'
it('keeps the worktree label verbatim in the packaged menu bar name', () => {
  setApimesUpstreamTestMode(false)
  expect(baseTooltip(null)).toBe('APIMes Studio')
  expect(baseTooltip({ label: null })).toBe('APIMes Studio DEV')
  expect(baseTooltip({ label: 'Orca' })).toBe('APIMes Studio DEV (Orca)')
})
