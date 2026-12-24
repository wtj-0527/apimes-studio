// @vitest-environment happy-dom
import { renderHook } from '@testing-library/react'
import { expect, it } from 'vitest'
import { normalizeDesktopPairingInput } from './desktop-access'
import { useDesktopFailure } from './desktop-failure'

it('removes whitespace from codes but preserves access link contents', () => {
  expect(normalizeDesktopPairingInput('  I l\r\n-\tfixture ')).toBe('Il-fixture')
  expect(normalizeDesktopPairingInput(' https://example.invalid/?name=Home PC ')).toBe(
    'https://example.invalid/?name=Home PC'
  )
})

it('suggests checking accounts only for ambiguous invite failures', () => {
  const { result, rerender } = renderHook((error: string) => useDesktopFailure(error), {
    initialProps: 'invite_invalid'
  })
  expect(result.current).toContain('same account')
  for (const error of ['expired', 'revoked']) {
    rerender(error)
    expect(result.current).toBe('This pairing code is invalid or expired. Copy a new one.')
  }
})
