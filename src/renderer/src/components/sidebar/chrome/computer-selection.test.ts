import { defaultEnvironmentId } from '../../settings/runtime-environments/catalog/runtime-environment-selection'
import { it, expect, vi, afterEach } from 'vitest'
import { createTestStore } from '@/store/testing/app-store-test-fixture'
import { publicRuntimeEnvironment } from '@/runtime/rpc/testing/paired-runtime-environment-test-fixture'
import { computerSelection, selectComputer, computerDefaultValue } from './computer-selection'

const hosts = [{ id: 'local' }, { id: 'runtime:amber' }] as const
afterEach(() => {
  vi.unstubAllGlobals()
})
it('switches both filters, preserving the project default until explicitly changed, and retires both together', () => {
  vi.stubGlobal('window', { api: { ui: { set: async () => {} } } })
  const store = createTestStore()
  store.getState().setRuntimeEnvironments([publicRuntimeEnvironment({ id: 'amber' })])
  const original = store.getState().settings?.activeRuntimeEnvironmentId
  selectComputer(hosts, 'runtime:amber', store.getState())
  expect(store.getState()).toMatchObject({
    workspaceHostScope: 'runtime:amber',
    visibleWorkspaceHostIds: ['runtime:amber'],
    botsVisibleHostIds: ['runtime:amber']
  })
  expect(store.getState().settings?.activeRuntimeEnvironmentId).toBe(original)
  store.getState().setRuntimeEnvironments([])
  expect(store.getState()).toMatchObject({
    workspaceHostScope: 'all',
    visibleWorkspaceHostIds: null,
    botsVisibleHostIds: null
  })
})
it('distinguishes mixed filters and resolves default targets through merged hosts', () => {
  expect(computerSelection(hosts, ['local'], null)).toBe('custom')
  expect(computerSelection(hosts, ['local'], ['runtime:amber'])).toBe('custom')
  expect(computerSelection(hosts, ['runtime:amber', 'local'], ['local', 'runtime:amber'])).toBe(2)
  expect(computerDefaultValue(hosts[0])).toBe('__local__')
  expect(computerDefaultValue({ id: 'ssh:item', aliasHostIds: ['runtime:amber'] })).toBe('amber')
  expect(computerDefaultValue({ id: 'ssh:item' })).toBeNull()
})

it('switches a saved server preference back to local and decodes remote IDs', () => {
  expect(defaultEnvironmentId(computerDefaultValue(hosts[0])!, true)).toBeNull()
  expect(defaultEnvironmentId(computerDefaultValue({ id: 'runtime:lake%20studio' })!, true)).toBe(
    'lake studio'
  )
})
