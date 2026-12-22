import { expect, it } from 'vitest'
import { modelFavorites } from './model-favorites'

it('migrates picker aliases once and keeps removals across devices and agent switches', () => {
  const legacy = {
    claude: {
      pins: ['own:opus', 'apimes:opus'],
      recent: ['apimes:opus', 'apimes:opus'],
      revision: 10
    },
    pi: { pins: ['apimes:apimes/opus', 'own:pi'], recent: ['apimes:apimes/opus'], revision: 2 }
  }
  expect(modelFavorites(legacy, 'claude')?.reply.merged).toEqual({
    pins: ['own:opus', 'apimes:opus'],
    recent: ['apimes:opus', 'apimes:opus']
  })
  const remove = modelFavorites(legacy, 'hermes', {
    action: 'remove',
    key: 'apimes:custom:apimes:opus'
  })
  expect(remove?.reply.revision).toBe(11)
  const pin = modelFavorites(remove?.store, 'pi', { action: 'pin', key: 'apimes:apimes/gpt' })
  expect(pin?.reply.pins).toEqual(['apimes:apimes/gpt', 'own:pi'])
  expect(pin?.reply.revision).toBe(12)
  expect(modelFavorites(pin?.store, 'claude')?.reply.merged).toEqual({
    pins: ['apimes:gpt', 'own:opus'],
    recent: []
  })
})

it('preserves overflow pins while keeping old phone replies bounded', () => {
  const legacy = {
    claude: { pins: Array.from({ length: 50 }, (_, i) => `apimes:m${i}`), revision: 1, recent: [] },
    codex: { pins: ['apimes:extra'], revision: 0, recent: [] }
  }
  const result = modelFavorites(legacy, 'claude', { action: 'record', key: 'apimes:extra' })
  expect(result?.reply.pins).toHaveLength(50)
  expect(result?.reply.merged.pins).toHaveLength(51)
  expect(
    modelFavorites(result?.store, 'pi', { action: 'pin', key: 'apimes:apimes/new' })
  ).toBeNull()
  expect(
    modelFavorites(result?.store, 'codex', { action: 'unpin', key: 'apimes:extra' })?.reply.merged
      .pins
  ).toEqual(legacy.claude.pins)
})
