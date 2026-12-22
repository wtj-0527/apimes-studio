// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { afterEach, expect, it } from 'vitest'
import { setApimesUpstreamTestMode } from '../../branding/apimes-fork-mode'
import type { ModelFavoriteState } from './apimes-model-favorites'
import { createModelFavoritesHook } from './use-model-favorites'

const useFavorites = createModelFavoritesHook({ useEffect, useMemo, useSyncExternalStore })

afterEach(() => {
  cleanup()
  setApimesUpstreamTestMode(true)
})

it('retains a snapshot during a delayed reopen refresh only for the same host and agent', async () => {
  setApimesUpstreamTestMode(false)
  let pending = Promise.withResolvers<ModelFavoriteState>()
  const request = () => pending.promise
  const initialProps = { agent: 'claude', open: true, request }
  const { result, rerender } = renderHook(
    ({ agent, request, open }) => useFavorites(agent, request, open, true),
    { initialProps }
  )
  async function reply(revision: number, key: string) {
    await act(async () => {
      pending.resolve({ revision, pins: [key], recent: [] })
      await pending.promise
      pending = Promise.withResolvers<ModelFavoriteState>()
    })
  }
  await reply(1, 'own:opus')
  rerender({ ...initialProps, open: false })
  rerender(initialProps)
  expect(result.current?.state.pins).toEqual(['own:opus'])
  await reply(2, 'own:sonnet')
  expect(result.current?.state.pins).toEqual(['own:sonnet'])
  rerender({ ...initialProps, agent: 'codex' })
  expect(result.current).toBeUndefined()
  await reply(1, 'own:gpt')
  expect(result.current?.state.pins).toEqual(['own:gpt'])
  rerender({ ...initialProps, agent: 'codex', request: () => pending.promise })
  expect(result.current).toBeUndefined()
})
