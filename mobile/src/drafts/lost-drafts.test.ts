import { beforeEach, expect, it, vi } from 'vitest'
import { createDeviceStore } from '../device-store/device-store'
import type { DeviceStore } from '../device-store/device-store-contract'
import { DRAFT_KEY_INDEX, deviceStoreRows } from '../device-store/device-store-files'
import { encodeDeviceStoreValue } from '../device-store/device-store-value-codec'
import { createFakeGenerationFileSystem } from '../mobile-web-shell/generations/generation-file-system-fake'
import type { GenerationFileSystem } from '../mobile-web-shell/generations/generation-store-file-system'
import { workspaceScopedKey } from '../mobile-web-shell/page-storage/page-storage-keys'
import { appKey } from '../storage/app-storage-names'
import { durableDraftRowKey, workspaceDraftRowKey } from './durable-draft-rows'
import { findLostDrafts } from './lost-drafts'
import { markdownDraftIndexKey, markdownTabDraftKey } from './markdown-draft-index'

const phone = vi.hoisted(() => ({ storage: new Map<string, string>() }))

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
    getAllKeys: async () => [...phone.storage.keys()],
    multiGet: async (keys: string[]) => keys.map((key) => [key, phone.storage.get(key) ?? null])
  }
}))

const GONE = 'repo-1::/work/checkout'
const KEPT = 'repo-1::/work/kept'
const host = {
  id: 'new',
  mergedFrom: ['old', 'older'],
  formerWorkspaces: [
    { id: GONE, name: 'Checkout' },
    { id: 'repo-1::/work/empty' },
    { id: KEPT, name: 'Kept' }
  ]
}
const chat = (drafts: Record<string, string>) => ({
  chatDrafts: Object.fromEntries(Object.entries(drafts).map(([tab, text]) => [tab, { text }]))
})

const ROOTS = { cache: 'file:///cache', draft: 'file:///draft' }
/** The store as a launch of the app opens it. */
const storeOn = (fileSystem: GenerationFileSystem, isLocked = false) =>
  createDeviceStore({
    fileSystem,
    roots: ROOTS,
    keychain: {
      read: async () => {
        if (isLocked) {
          throw new Error('locked')
        }
        return 'ab'.repeat(32)
      },
      write: async () => {}
    },
    loadPairedHostIds: async () => ['new', 'old', 'older'],
    formerHostIds: async (id) => (id === 'new' ? ['old', 'older'] : [])
  })
const sealIn = (store: DeviceStore, hostId: string, rows: [string, unknown][]) =>
  store.write(
    hostId,
    'draft',
    rows.map(([key, value]) => ({ key, value: encodeDeviceStoreValue(value) }))
  )

/** The phone after a merge: the sealed drafts are still under the host that was taken off. */
async function mergedPhone(isLocked = false) {
  const store = storeOn(createFakeGenerationFileSystem(), isLocked)
  const seal = (rows: [string, unknown][], hostId = 'old') => sealIn(store, hostId, rows)
  const scope = { hostId: 'old', worktreeId: GONE }
  await seal([
    [durableDraftRowKey('chat', GONE, ''), chat({ one: 'first chat', two: 'second chat' })],
    [durableDraftRowKey('chat', KEPT, ''), chat({ one: 'its place is still there' })],
    [workspaceDraftRowKey('commit', scope, ''), { message: 'half a commit message' }],
    [markdownDraftIndexKey(scope), [{ tabId: 'doc', title: 'Notes', relativePath: 'notes.md' }]],
    [markdownTabDraftKey(scope, 'doc'), { content: '# Unsaved', baseHash: 'x', savedAt: 1 }]
  ])
  await seal([[durableDraftRowKey('chat', GONE, ''), chat({ one: 'first chat' })]], 'older')
  await seal(
    [[durableDraftRowKey('chat', GONE, ''), chat({ one: 'typed after the merge' })]],
    'new'
  )
  const legacy = workspaceScopedKey(appKey('terminalDrafts:'), 'old', 'repo-1::/work/unnamed')
  phone.storage.set(legacy, JSON.stringify(chat({ one: 'older build' })))
  const find = () => findLostDrafts(store, host)
  return { store, find, legacy }
}
const shown = (drafts: readonly { title: string; text: string }[]) =>
  drafts.map(({ title, text }) => [title, text]).sort()
const ALL = [
  ['Checkout · Notes', '# Unsaved'],
  ['Checkout', 'first chat'],
  ['Checkout', 'first chat'],
  ['Checkout', 'half a commit message'],
  ['Checkout', 'second chat'],
  ['Kept', 'its place is still there'],
  ['unnamed', 'older build']
]

beforeEach(() => {
  phone.storage.clear()
})

it('finds every draft of the merged hosts where it was typed, and keeps it', async () => {
  const { find } = await mergedPhone()
  expect(shown(await find())).toEqual(ALL)
  expect(shown(await find())).toEqual(ALL)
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
  const older = workspaceScopedKey(appKey('terminalDrafts:'), 'old', GONE)
  const save = (draft: object) =>
    phone.storage.set(
      older,
      JSON.stringify({ chatDrafts: { one: { text: 'first chat', ...draft } } })
    )
  // The other merged host has one of the same text too.
  const both = async () => (await find()).filter(({ text }) => text === 'first chat').slice(0, -1)
  save({})
  expect(await both()).toHaveLength(1)
  save({ images: [image] })
  const drafts = await both()
  expect(drafts.map(({ attachments }) => attachments).sort()).toEqual([0, 1])
  await drafts.find(({ attachments }) => attachments === 0)!.remove()
  expect((await both()).map(({ attachments }) => attachments)).toEqual([1])
})

it('says so while the drafts can not be read', async () => {
  const { find } = await mergedPhone(true)
  await expect(find()).rejects.toThrow('can not be read')
})

const APP = 'repo::/app'
const appScope = { hostId: 'old', worktreeId: APP }
const CHAT_ROW: [string, unknown] = [durableDraftRowKey('chat', APP, ''), chat({ one: 'unsent' })]
const COMMIT_ROW: [string, unknown] = [
  workspaceDraftRowKey('commit', appScope, ''),
  { message: 'half a commit' }
]
/** Nothing on the phone names the old host's workspaces but the drafts themselves. */
const unnamed = { id: 'new', mergedFrom: ['old'], formerWorkspaces: [] }
const indexFile = deviceStoreRows(ROOTS, 'old', 'draft', [DRAFT_KEY_INDEX])[0]!.uri

it('finds drafts in workspaces the phone knows nothing of, also after a restart', async () => {
  const disk = createFakeGenerationFileSystem()
  await sealIn(storeOn(disk), 'old', [CHAT_ROW, COMMIT_ROW])
  await sealIn(storeOn(disk), 'new', [[CHAT_ROW[0], chat({ one: 'typed on the new one' })]])
  const find = async () => findLostDrafts(storeOn(disk), unnamed)
  expect(shown(await find())).toEqual([
    ['app', 'half a commit'],
    ['app', 'unsent']
  ])
  expect(await (await find()).find(({ text }) => text === 'unsent')!.remove()).toBe('removed')
  expect(shown(await find())).toEqual([['app', 'half a commit']])
  const kept = await storeOn(disk).read('new', 'draft', [CHAT_ROW[0]])
  expect(kept).toEqual({
    status: 'ok',
    values: [encodeDeviceStoreValue(chat({ one: 'typed on the new one' }))]
  })
})

it('finds file edits, pull request texts and comments too', async () => {
  const disk = createFakeGenerationFileSystem()
  const remote = { ...appScope, executionHost: 'runtime:box' }
  const long = { ...appScope, worktreeId: `repo::/${'long/'.repeat(120)}app` }
  const edit = { content: 'edited', baseHash: 'x', savedAt: 1 }
  await sealIn(storeOn(disk), 'old', [
    [workspaceDraftRowKey('fileEdit', appScope, 'src/a.ts'), edit],
    [workspaceDraftRowKey('fileNote', remote, 'b.ts'), { note: 'a note' }],
    [workspaceDraftRowKey('prComment', appScope, '/o/r#7#new'), { body: 'a comment' }],
    [
      workspaceDraftRowKey('prCreate', appScope, 'branch'),
      { title: 'A title', body: 'A body', base: 'main', provider: 'github', draft: 'yes' }
    ],
    [workspaceDraftRowKey('prEdit', appScope, 'r:body'), { text: 'new body', against: 'hash' }],
    [workspaceDraftRowKey('commit', long, ''), { message: 'far down' }],
    [markdownDraftIndexKey(appScope), [{ tabId: 'd', title: 'Notes', relativePath: 'n.md' }]],
    [markdownTabDraftKey(appScope, 'd'), { ...edit, content: '# Unsaved' }],
    [durableDraftRowKey('bot-group-closed-threads', '', 'x'), { closed: 'thread' }]
  ])
  expect(shown(await findLostDrafts(storeOn(disk), unnamed))).toEqual([
    ['', 'far down'],
    ['app · Notes', '# Unsaved'],
    ['app · a.ts', 'edited'],
    ['app · b.ts', 'a note'],
    ['app', 'A title\n\nA body'],
    ['app', 'a comment'],
    ['app', 'new body']
  ])
})

it.each(['missing', 'damaged'])('keeps every draft when the list of them is %s', async (state) => {
  const disk = createFakeGenerationFileSystem()
  await sealIn(storeOn(disk), 'old', [CHAT_ROW, COMMIT_ROW])
  await (state === 'missing'
    ? disk.delete(indexFile)
    : disk.writeBytes(indexFile, new Uint8Array(40)))
  const store = storeOn(disk)
  await store.runLaunchMaintenance()
  expect(shown(await findLostDrafts(store, unnamed))).toEqual([])
  // The new host has found the workspace again, and from then on it needs no naming.
  const both = [
    ['Checkout', 'half a commit'],
    ['Checkout', 'unsent']
  ]
  expect(shown(await findLostDrafts(store, unnamed, [{ id: APP, name: 'Checkout' }]))).toEqual(both)
  expect(shown(await findLostDrafts(storeOn(disk), unnamed))).toEqual([
    ['app', 'half a commit'],
    ['app', 'unsent']
  ])
})

it('lists a draft that outlives the day its list was last written', async () => {
  vi.useFakeTimers({ now: 0 })
  const disk = createFakeGenerationFileSystem()
  const day = 24 * 60 * 60 * 1000
  await sealIn(storeOn(disk), 'old', [CHAT_ROW, COMMIT_ROW])
  vi.setSystemTime(20 * day)
  await sealIn(storeOn(disk), 'old', [CHAT_ROW])
  vi.setSystemTime(35 * day)
  vi.useRealTimers()
  vi.spyOn(Date, 'now').mockReturnValue(35 * day)
  const store = storeOn(disk)
  await store.runLaunchMaintenance()
  expect(shown(await findLostDrafts(store, unnamed))).toEqual([['app', 'unsent']])
  vi.restoreAllMocks()
})

it('says so while the list of the drafts can not be read, and never writes a shorter one', async () => {
  const disk = createFakeGenerationFileSystem()
  await sealIn(storeOn(disk), 'old', [CHAT_ROW])
  const { readBytes } = disk
  disk.readBytes = async (uri) => {
    if (uri === indexFile) {
      throw new Error('unreadable')
    }
    return readBytes(uri)
  }
  const store = storeOn(disk)
  await expect(findLostDrafts(store, unnamed)).rejects.toThrow('can not be read')
  expect(await sealIn(store, 'old', [COMMIT_ROW])).toEqual({ written: true })
  disk.readBytes = readBytes
  expect(shown(await findLostDrafts(storeOn(disk), unnamed))).toEqual([['app', 'unsent']])
})
