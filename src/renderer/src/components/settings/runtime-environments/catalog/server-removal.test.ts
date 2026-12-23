import { expect, it } from 'vitest'
import { advanceServerRemoval, serverRemovalStep, type ServerRemovalState } from './server-removal'

function server(): ServerRemovalState {
  return {
    managed: true,
    active: false,
    offline: false,
    serverReplaced: false,
    onSwitchLocal: async () => true,
    onManagedRemove: async (action) => action === 'stop',
    onReconnect: async () => true,
    onRemove: async () => {
      throw new Error('Managed server cannot use manual removal')
    }
  }
}

it('requires a fresh confirmation after switching away from a default host', async () => {
  const state = { ...server(), active: true }
  expect(await advanceServerRemoval(state)).toBe('continue')
  expect(serverRemovalStep(state)).toBe('switch')
  state.active = false
  expect(serverRemovalStep(state)).toBe('stop')
  expect(await advanceServerRemoval(state)).toBe('removed')
})

it('keeps the default protected after a failed switch', async () => {
  const state = { ...server(), active: true, onSwitchLocal: async () => false }
  expect(await advanceServerRemoval(state)).toBe('failed')
  expect(serverRemovalStep(state)).toBe('switch')
})

it('never falls back to forgetting a server when stopping fails', async () => {
  const state: ServerRemovalState = {
    ...server(),
    onManagedRemove: async (action) => action === 'forget'
  }
  expect(await advanceServerRemoval(state)).toBe('failed')
})

it('only offers local forgetting while offline and requires confirmation after reconnect', async () => {
  const state: ServerRemovalState = {
    ...server(),
    offline: true,
    onManagedRemove: async (action) => action === 'forget'
  }
  expect(serverRemovalStep(state)).toBe('forget')
  expect(await advanceServerRemoval(state)).toBe('removed')
  expect(await advanceServerRemoval(state, true)).toBe('continue')
  state.offline = false
  expect(serverRemovalStep(state)).toBe('stop')
  expect(await advanceServerRemoval(state, true)).toBe('failed')
})

it('removes a manual pairing without stopping its service', async () => {
  const state = {
    ...server(),
    managed: false,
    offline: true,
    onManagedRemove: async () => false,
    onRemove: async () => true
  }
  expect(await advanceServerRemoval(state)).toBe('removed')
})

it('only forgets a replaced server even when the status probe also failed', async () => {
  const state: ServerRemovalState = {
    ...server(),
    serverReplaced: true,
    offline: true,
    onReconnect: async () => {
      throw new Error('Cannot reconnect with an obsolete pairing')
    },
    onManagedRemove: async (action) => action === 'forget'
  }
  expect(serverRemovalStep(state)).toBe('replaced')
  expect(await advanceServerRemoval(state, true)).toBe('failed')
  expect(await advanceServerRemoval(state)).toBe('removed')
})
