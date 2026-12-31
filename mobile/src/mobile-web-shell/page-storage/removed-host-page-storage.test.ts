import { beforeEach, expect, it, vi } from 'vitest'
import { appKey } from '../../storage/app-storage-names'
import { workspaceScopedKey } from './page-storage-keys'
import { forgetRemovedHostsDrafts } from './removed-host-page-storage'

const storage = vi.hoisted(() => new Map<string, string>())
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => storage.get(key) ?? null,
    setItem: async (key: string, value: string) => void storage.set(key, value),
    removeItem: async (key: string) => void storage.delete(key),
    getAllKeys: async () => [...storage.keys()]
  }
}))

const draftOf = (hostId: string) => workspaceScopedKey(appKey('terminalDrafts:'), hostId, 'w')
const HOSTS = JSON.stringify([{ id: 'kept', mergedFrom: ['merged'], later: { host: 'other' } }])
const left = () => ['kept', 'merged', 'other', 'removed'].filter((id) => storage.has(draftOf(id)))

beforeEach(() => {
  storage.clear()
  for (const id of ['kept', 'merged', 'other', 'removed']) {
    storage.set(draftOf(id), 'text')
  }
})

it('clears only the drafts of hosts that the list names nowhere', async () => {
  storage.set(appKey('hosts'), HOSTS)
  await forgetRemovedHostsDrafts()
  expect(left()).toEqual(['kept', 'merged', 'other'])
  storage.set(appKey('hosts'), '[]')
  await forgetRemovedHostsDrafts()
  expect(left()).toEqual([])
})

it.each([
  null,
  '',
  HOSTS.slice(0, HOSTS.indexOf('["merged')),
  HOSTS.slice(0, HOSTS.indexOf('"merged"')),
  HOSTS.slice(0, -1),
  'not a list',
  'null',
  '{}',
  '"text"',
  '[null]',
  '[{}]'
])('deletes no draft by a list of hosts that is damaged: %s', async (hosts) => {
  if (hosts !== null) {
    storage.set(appKey('hosts'), hosts)
  }
  await forgetRemovedHostsDrafts().catch(() => {})
  expect(left()).toEqual(['kept', 'merged', 'other', 'removed'])
})
