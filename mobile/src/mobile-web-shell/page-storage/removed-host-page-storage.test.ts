import { beforeEach, expect, it, vi } from 'vitest'
import { appKey } from '../../storage/app-storage-names'
import { workspaceScopedKey } from './page-storage-keys'
import {
  forgetHostPageStorage,
  forgetRemovedHostsDrafts,
  isForgottenHostKey
} from './removed-host-page-storage'

const storage = vi.hoisted(() => new Map<string, string>())
const disk = vi.hoisted(() => ({ isFull: false }))
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => storage.get(key) ?? null,
    setItem: async (key: string, value: string) => void storage.set(key, value),
    removeItem: async (key: string) => {
      if (disk.isFull) {
        throw new Error('storage failed')
      }
      storage.delete(key)
    },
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

it.each(['[null]', JSON.stringify([{ id: 'kept' }, {}])])(
  'by a list with a damaged entry clears only what a cut-off removal left: %s',
  async (hosts) => {
    disk.isFull = true
    await forgetHostPageStorage('removed').catch(() => {})
    await forgetHostPageStorage('merged', { keepDrafts: true }).catch(() => {})
    disk.isFull = false
    expect(left()).toEqual(['kept', 'merged', 'other', 'removed'])
    storage.set(appKey('hosts'), hosts)
    await forgetRemovedHostsDrafts()
    expect(left()).toEqual(['kept', 'merged', 'other'])
    await forgetRemovedHostsDrafts()
    expect(left()).toEqual(['kept', 'merged', 'other'])
    expect(storage.size).toBe(4)
  }
)

it('lets an open page store nothing more for a computer that was removed', async () => {
  expect(isForgottenHostKey(draftOf('gone'), 'gone')).toBe(false)
  await forgetHostPageStorage('gone')
  expect(isForgottenHostKey(draftOf('gone'), 'gone')).toBe(true)
  expect(isForgottenHostKey(appKey('terminalTextScale'), 'gone')).toBe(false)
  expect(isForgottenHostKey(draftOf('kept'), 'kept')).toBe(false)
})
