// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { useApimesFeedback } from './apimes-feedback-parts'

it('starts public and preserves a private draft across a failed GitHub launch', async () => {
  const { result, rerender } = renderHook((open: boolean) => useApimesFeedback(open), {
    initialProps: true
  })
  await act(async () => {
    await Promise.resolve()
  })
  expect(result.current.github).toBe(true)
  act(() => result.current.setGithub(false))
  act(() => result.current.setFooter('Shell: /private/bash'))
  act(() => result.current.setGithub(true))
  const api = window.api
  try {
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: { shell: { openUrl: vi.fn().mockRejectedValue(new Error('offline')) } }
    })
    expect(await result.current.openIssue()).toBe(false)
  } finally {
    Object.defineProperty(window, 'api', { configurable: true, value: api })
  }
  act(() => result.current.setGithub(false))
  expect(result.current.footer).toBe('Shell: /private/bash')
  rerender(false)
  rerender(true)
  expect(result.current.github).toBe(true)
})
