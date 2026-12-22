// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import { expect, it } from 'vitest'
import { useApimesFeedback } from './apimes-feedback-parts'

it('keeps private footer edits separate and respects deleted public metadata across switches', async () => {
  const { result } = renderHook(() => useApimesFeedback(true, 'draft & more'))
  await act(async () => {
    await Promise.resolve()
  })
  act(() => {
    result.current.setFooter('Shell: /home/alice/bash')
    result.current.setGithub(true)
  })
  act(() => result.current.setEnvironment({ version: '', os: '' }))
  act(() => result.current.setGithub(false))
  expect(result.current.footer).toBe('Shell: /home/alice/bash')
  act(() => result.current.setGithub(true))
  expect(result.current.issue?.url).toBe(
    'https://github.com/wtj-0527/apimes-studio-feedback/issues/new?template=feature.yml&description=draft+%26+more'
  )
})
