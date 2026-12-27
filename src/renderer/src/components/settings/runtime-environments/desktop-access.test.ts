// @vitest-environment happy-dom
import { renderHook } from '@testing-library/react'
import { expect, it } from 'vitest'
import { useDesktopFailure } from './desktop-failure'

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
