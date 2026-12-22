import { expect, it } from 'vitest'
import {
  favoriteKey,
  frequentModels,
  updateFavorites,
  type ModelFavoriteState
} from './apimes-model-favorites'

it('keeps the official pin separate across sign-in, even when APIMes lists the same id', () => {
  const plan = { value: 'opus', description: 'APIMes' }
  const official = { value: 'own/opus' }
  const pin = favoriteKey('claude', official)
  const state = { pins: [pin], recent: ['apimes:opus', 'own:opus'], revision: 1 }
  expect(frequentModels('claude', [plan, official], state).rows).toEqual([
    { value: 'own/opus' },
    { value: 'opus', description: 'APIMes' }
  ])
  expect(frequentModels('claude', [plan], state).unavailable).toEqual(['own:opus'])
  expect(frequentModels('claude', [{ value: 'opus' }], state).rows).toEqual([{ value: 'opus' }])
})

it('ranks five available unpinned ids in the last twenty selections with newest ties first', () => {
  let state: ModelFavoriteState = { pins: ['own:p'], recent: [], revision: 0 }
  for (const id of 'zzzzzzzzzzzzzzzzzzzzabcdefappppppppppppx') {
    state = updateFavorites(state, { action: 'record', key: `own:${id}` })
  }
  const listed = [...'abcdefpz'].map((id) => ({ id }))
  expect(frequentModels('codex', listed, state).rows.map((row) => row.id)).toEqual([
    'p',
    'a',
    'f',
    'e',
    'd',
    'c'
  ])
  const removed = updateFavorites(state, { action: 'remove', key: 'own:p' })
  expect(frequentModels('codex', listed, removed).rows.map((row) => row.id)).toEqual([
    'a',
    'f',
    'e',
    'd',
    'c'
  ])
})
