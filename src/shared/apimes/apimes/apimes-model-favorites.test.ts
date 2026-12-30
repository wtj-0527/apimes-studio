import { APIMES_AGENT_WIRING } from './apimes-agent-wiring'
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
  const elsewhere = { ...state, elsewhere: true as const }
  expect(frequentModels('claude', [plan], elsewhere)).toMatchObject({
    rows: [plan],
    unavailable: []
  })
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

it('matches a shared pin to each agent’s actual picker id without stripping model namespaces', () => {
  for (const [agent, wiring] of Object.entries(APIMES_AGENT_WIRING)) {
    if (!wiring) {
      continue
    }
    for (const protocol of ['messages', 'responses', 'chat'] as const) {
      const value = wiring.pickerModelId('apimes-org/model:v2', protocol)
      const choice = { value, description: 'APIMes' }
      const group = frequentModels(agent, [choice], {
        pins: ['apimes:apimes-org/model:v2', 'apimes:absent'],
        recent: [],
        revision: 1
      })
      expect(group.rows, agent).toEqual([choice])
      expect(group.unavailable).toEqual([])
    }
  }
  const tuple = { value: '["apimes-messages","org/opus"]' }
  expect(
    frequentModels('dsh', [tuple], { pins: ['apimes:org/opus'], recent: [], revision: 1 }).rows
  ).toEqual([tuple])
})
