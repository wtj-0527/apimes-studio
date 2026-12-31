import { beforeEach, expect, it, vi } from 'vitest'
import { createDeviceStore } from '../device-store/device-store'
import { encodeDeviceStoreValue } from '../device-store/device-store-value-codec'
import { createFakeGenerationFileSystem } from '../mobile-web-shell/generations/generation-file-system-fake'
import { workspaceScopedKey } from '../mobile-web-shell/page-storage/page-storage-keys'
import { appKey } from '../storage/app-storage-names'
import { durableDraftRowKey, workspaceDraftRowKey } from './durable-draft-rows'
import { findLostDrafts } from './lost-drafts'
import { markdownDraftIndexKey, markdownTabDraftKey } from './markdown-draft-index'

const phone = vi.hoisted(() => ({ storage: new Map<string, string>(), hosts: new Array<object>() }))

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) }
}))
vi.mock('expo-file-system', () => ({}))
vi.mock('expo-secure-store', () => ({ WHEN_UNLOCKED_THIS_DEVICE_ONLY: 1 }))
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => phone.storage.get(key) ?? null,
    setItem: async (key: string, value: string) => void phone.storage.set(key, value),
    removeItem: async (key: string) => void phone.storage.delete(key),
    multiGet: async (keys: string[]) => keys.map((key) => [key, phone.storage.get(key) ?? null])
  }
}))
vi.mock('../host-catalog/host-list-mutation-queue', () => ({
  mutateStoredHosts: async (change: (hosts: object[]) => object[]) =>
    void (phone.hosts = change(phone.hosts))
}))

const GONE = 'repo-1::/work/checkout'
const KEPT = 'repo-1::/work/kept'
const host = {
  id: 'new',
  formerWorkspaces: [
    { id: GONE, name: 'Checkout' },
    { id: 'repo-1::/work/unnamed' },
    { id: 'repo-1::/work/empty' },
    { id: KEPT, name: 'Kept' }
  ]
}
const chat = (drafts: Record<string, string>) => ({
  chatDrafts: Object.fromEntries(Object.entries(drafts).map(([tab, text]) => [tab, { text }]))
})

/** The phone after a merge: the sealed drafts are still under the host that was taken off. */
async function mergedPhone(isLocked = false) {
  const store = createDeviceStore({
    fileSystem: createFakeGenerationFileSystem(),
    roots: { cache: 'file:///cache', draft: 'file:///draft' },
    keychain: {
      read: async () => {
        if (isLocked) {
          throw new Error('locked')
        }
        return 'ab'.repeat(32)
      },
      write: async () => {}
    },
    loadPairedHostIds: async () => ['new', 'old'],
    formerHostIds: async (id) => (id === 'new' ? ['old'] : [])
  })
  const seal = (rows: [string, unknown][]) =>
    store.write(
      'old',
      'draft',
      rows.map(([key, value]) => ({ key, value: encodeDeviceStoreValue(value) }))
    )
  const scope = { hostId: 'old', worktreeId: GONE }
  await seal([
    [durableDraftRowKey('chat', GONE, ''), chat({ one: 'first chat', two: 'second chat' })],
    [durableDraftRowKey('chat', KEPT, ''), chat({ one: 'still has its place' })],
    [workspaceDraftRowKey('commit', scope, ''), { message: 'half a commit message' }],
    [markdownDraftIndexKey(scope), [{ tabId: 'doc', title: 'Notes', relativePath: 'notes.md' }]],
    [markdownTabDraftKey(scope, 'doc'), { content: '# Unsaved', baseHash: 'x', savedAt: 1 }]
  ])
  const legacy = workspaceScopedKey(appKey('terminalDrafts:'), 'new', 'repo-1::/work/unnamed')
  phone.storage.set(legacy, JSON.stringify(chat({ one: 'older build' })))
  const find = () => findLostDrafts(store, host, new Set([KEPT, 'repo-2::/work/checkout']))
  return { store, find, legacy }
}
const shown = (drafts: readonly { title: string; text: string }[]) =>
  drafts.map(({ title, text }) => [title, text]).sort()
const ALL = [
  ['Checkout · Notes', '# Unsaved'],
  ['Checkout', 'first chat'],
  ['Checkout', 'half a commit message'],
  ['Checkout', 'second chat'],
  ['unnamed', 'older build']
]

beforeEach(() => {
  phone.storage.clear()
  phone.hosts = [host]
})

it('finds each draft whose workspace the merged computer no longer has, and keeps it', async () => {
  const { find } = await mergedPhone()
  expect(shown(await find())).toEqual(ALL)
  expect(shown(await find())).toEqual(ALL)
  // Only what holds nothing is looked at no more; one with its place back may lose it again.
  expect(phone.hosts).toEqual([
    { ...host, formerWorkspaces: host.formerWorkspaces.filter(({ id }) => !id.endsWith('empty')) }
  ])
})

it('deletes only the draft it is told to', async () => {
  const { find } = await mergedPhone()
  for (const [title, text] of ALL) {
    const before = await find()
    const draft = before.find((one) => one.title === title && one.text === text)!
    expect(await draft.remove()).toBe('removed')
    expect(shown(await find())).toEqual(shown(before.filter((one) => one !== draft)))
  }
})

it('leaves a draft that is no longer the one shown', async () => {
  const { find, legacy } = await mergedPhone()
  const draft = (await find()).find(({ text }) => text === 'older build')!
  phone.storage.set(legacy, JSON.stringify(chat({ one: 'typed since' })))
  expect(await draft.remove()).toBe('changed')
  expect(shown(await find())).toContainEqual(['unnamed', 'typed since'])
})

const image = { path: '/tmp/a.png' }
const queued = { text: '', files: [], skills: [], skillOrigin: null, images: [image] }
it.each([
  ['an image', { images: [image] }],
  ['a queued message', { queued: [queued] }]
])('leaves a draft that got %s since, its text the same', async (_name, more) => {
  const { find, legacy } = await mergedPhone()
  const draft = (await find()).find(({ text }) => text === 'older build')!
  const now = JSON.stringify({ chatDrafts: { one: { text: 'older build', ...more } } })
  phone.storage.set(legacy, now)
  expect(await draft.remove()).toBe('changed')
  expect(phone.storage.get(legacy)).toBe(now)
  const again = (await find()).find(({ text }) => text === 'older build')!
  expect(again.attachments).toBe(1)
  expect(await again.remove()).toBe('removed')
})

it('tells two drafts of one chat apart by what is attached', async () => {
  const { find } = await mergedPhone()
  const older = workspaceScopedKey(appKey('terminalDrafts:'), 'new', GONE)
  const save = (draft: object) =>
    phone.storage.set(
      older,
      JSON.stringify({ chatDrafts: { one: { text: 'first chat', ...draft } } })
    )
  const both = async () => (await find()).filter(({ text }) => text === 'first chat')
  save({})
  expect(await both()).toHaveLength(1)
  save({ images: [image] })
  const drafts = await both()
  expect(drafts.map(({ attachments }) => attachments).sort()).toEqual([0, 1])
  await drafts.find(({ attachments }) => attachments === 0)!.remove()
  expect((await both()).map(({ attachments }) => attachments)).toEqual([1])
})

it('forgets no workspace while the drafts can not be read', async () => {
  const { find } = await mergedPhone(true)
  await expect(find()).rejects.toThrow('can not be read')
  expect(phone.hosts).toEqual([host])
})
