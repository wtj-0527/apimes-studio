import { beforeEach, expect, it, vi } from 'vitest'
import { createDeviceStore } from '../device-store/device-store'
import type { DeviceStore } from '../device-store/device-store-contract'
import { deviceStoreRows, hostDirectoryUri } from '../device-store/device-store-files'
import { loadDeviceStoreKey } from '../device-store/device-store-key'
import { sealDeviceStoreValue } from '../device-store/device-store-seal'
import {
  decodeDeviceStoreValue,
  encodeDeviceStoreValue
} from '../device-store/device-store-value-codec'
import { createFakeGenerationFileSystem } from '../mobile-web-shell/generations/generation-file-system-fake'
import type { GenerationFileSystem } from '../mobile-web-shell/generations/generation-store-file-system'
import { workspaceScopedKey } from '../mobile-web-shell/page-storage/page-storage-keys'
import { appKey } from '../storage/app-storage-names'
import { durableDraftRowKey, workspaceDraftRowKey } from './durable-draft-rows'
import { dismissDamage, splitDamage } from '../home/dismissed-draft-damage'
import {
  createPageDeviceStore,
  publishPageDeviceStore
} from '../mobile-web-shell/bridge/page-storage/page-device-store'
import { serveDeviceStoreVerb } from '../mobile-web-shell/native-capabilities/device-store-verb-server'
import { grantsForRoute } from '../mobile-web-shell/routing/page-route-policy'
import { findLostDrafts as findAll } from './lost-drafts'
import {
  loadOrphanedMarkdownDrafts,
  markdownDraftIndexKey,
  markdownTabDraftKey
} from './markdown-draft-index'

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

const findLostDrafts = async (...args: Parameters<typeof findAll>) =>
  (await findAll(...args)).drafts
/** What one place holds. Compared once decoded, as the encoded bytes tell the time too. */
async function textAt(store: DeviceStore, hostId: string, key: string) {
  const read = await store.read(hostId, 'draft', [key])
  const raw = read.status === 'ok' ? read.values[0] : read.status
  return raw ? (decodeDeviceStoreValue(raw) ?? raw) : null
}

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
  expect(await textAt(storeOn(disk), 'new', CHAT_ROW[0])).toEqual(
    chat({ one: 'typed on the new one' })
  )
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

it('lists a launcher draft whose place is never empty, and edits typed over older ones', async () => {
  const disk = createFakeGenerationFileSystem()
  const launcher = (hostId: string) => durableDraftRowKey('workspaceCreate', '', hostId)
  const cutOff = { id: 's', at: 1, prompt: 'sent and cut off', note: '', attachments: '' }
  const edit = { content: 'newest', baseHash: 'x', savedAt: 2 }
  const older = { content: 'typed over', baseHash: 'x', savedAt: 1 }
  const fileKey = workspaceDraftRowKey('fileEdit', appScope, 'src/a.ts')
  await sealIn(storeOn(disk), 'old', [
    [
      launcher('old'),
      { prompt: 'fix the login', agentChoice: 'codex', sending: JSON.stringify([cutOff]) }
    ],
    [fileKey, { ...edit, older }]
  ])
  await sealIn(storeOn(disk), 'new', [[launcher('new'), { agentChoice: 'claude' }]])
  const find = async () => findLostDrafts(storeOn(disk), unnamed)
  expect(shown(await find())).toEqual([
    ['', 'sent and cut off\n\nfix the login'],
    ['app · a.ts', 'newest'],
    ['app · a.ts', 'typed over']
  ])
  expect(await (await find()).find(({ text }) => text === 'newest')!.remove()).toBe('removed')
  expect(await textAt(storeOn(disk), 'old', fileKey)).toEqual(older)
  expect(await textAt(storeOn(disk), 'new', launcher('new'))).toEqual({ agentChoice: 'claude' })
})

const FILE_ROW: [string, unknown] = [
  workspaceDraftRowKey('fileEdit', appScope, 'src/a.ts'),
  { content: 'edited', baseHash: 'x', savedAt: 1 }
]
const NOTE_ROW: [string, unknown] = [
  workspaceDraftRowKey('fileNote', appScope, 'b.ts'),
  { note: 'a note' }
]

// One failed write at each place, then the app is quit at once or goes on saving others.
it.each(['quits', 'goes on'])(
  'finds a file edit whatever single write failed beside it, when the app %s',
  async (next) => {
    let saved = 0
    for (let at = 0, isReached = true; isReached; at += 1) {
      const disk = createFakeGenerationFileSystem()
      const store = storeOn(disk)
      const { writeBytes } = disk
      let step = -1
      disk.writeBytes = async (...args) => {
        step += 1
        if (step === at) {
          throw new Error('disk full')
        }
        return writeBytes(...args)
      }
      const { written } = await sealIn(store, 'old', [FILE_ROW])
      isReached = step >= at
      if (next === 'goes on') {
        await sealIn(store, 'old', [COMMIT_ROW])
        await sealIn(store, 'old', [[COMMIT_ROW[0], { message: 'the whole commit' }]])
      }
      disk.writeBytes = writeBytes
      const again = storeOn(disk)
      await again.runLaunchMaintenance()
      const drafts = await findLostDrafts(again, unnamed)
      const edit = drafts.find(({ text }) => text === 'edited')
      expect([at, edit?.title]).toEqual([at, written ? 'app · a.ts' : undefined])
      saved += Number(written)
      if (edit) {
        expect(await edit.remove()).toBe('removed')
        expect(shown(await findLostDrafts(storeOn(disk), unnamed))).toEqual(
          next === 'goes on' ? [['app', 'the whole commit']] : []
        )
      }
    }
    expect(saved).toBeGreaterThan(0)
  }
)

/** Saves a draft the way versions up to 0.0.7 do, which name its key nowhere. */
async function sealUnnamed(disk: GenerationFileSystem, [key, value]: [string, unknown]) {
  const row = deviceStoreRows(ROOTS, 'old', 'draft', [key])[0]!
  const cryptoKey = await loadDeviceStoreKey({
    keychain: { read: async () => 'ab'.repeat(32), write: async () => {} },
    hasStoredValues: async () => true,
    wipeAllValues: async () => {}
  })
  const sealed = await sealDeviceStoreValue(cryptoKey!, row, encodeDeviceStoreValue(value))
  await disk.writeBytes(row.unkeyedUri!, sealed)
}

it('names the drafts of an older version once their workspace is known', async () => {
  const disk = createFakeGenerationFileSystem()
  await sealUnnamed(disk, CHAT_ROW)
  await sealUnnamed(disk, FILE_ROW)
  const store = storeOn(disk)
  await store.runLaunchMaintenance()
  expect(shown(await findLostDrafts(store, unnamed))).toEqual([])
  const known = [{ id: APP, name: 'Checkout' }]
  expect(shown(await findLostDrafts(store, unnamed, known))).toEqual([['Checkout', 'unsent']])
  expect(shown(await findLostDrafts(storeOn(disk), unnamed))).toEqual([['app', 'unsent']])
  expect(await textAt(storeOn(disk), 'old', FILE_ROW[0])).toEqual(FILE_ROW[1])
  expect(shown(await findLostDrafts(storeOn(disk), unnamed))).toHaveLength(2)
})

it('loses no draft of an older version when a change to its file is cut off', async () => {
  let steps = 0
  for (let isReached = true; isReached; steps += 1) {
    const disk = createFakeGenerationFileSystem()
    await sealUnnamed(disk, FILE_ROW)
    const { writeBytes, moveFile, delete: remove } = disk
    let left = steps
    const step = () => {
      left -= 1
      if (left < 0) {
        throw new Error('power loss')
      }
    }
    disk.writeBytes = async (...args) => (step(), writeBytes(...args))
    disk.moveFile = async (...args) => (step(), moveFile(...args))
    disk.delete = async (...args) => (step(), remove(...args))
    expect(await textAt(storeOn(disk), 'old', FILE_ROW[0])).toEqual(FILE_ROW[1])
    isReached = left < 0
    Object.assign(disk, { writeBytes, moveFile, delete: remove })
    const again = storeOn(disk)
    await again.runLaunchMaintenance()
    expect(await textAt(again, 'old', FILE_ROW[0])).toEqual(FILE_ROW[1])
    expect([steps, shown(await findLostDrafts(storeOn(disk), unnamed))]).toEqual([
      steps,
      [['app · a.ts', 'edited']]
    ])
    // Cleared for good, with no older file left to come back.
    await again.write('old', 'draft', [{ key: FILE_ROW[0], value: null }])
    expect(await textAt(again, 'old', FILE_ROW[0])).toBeNull()
  }
  expect(steps).toBeGreaterThan(3)
})

it('clears an older draft that was never read, for good', async () => {
  const disk = createFakeGenerationFileSystem()
  await sealUnnamed(disk, FILE_ROW)
  await storeOn(disk).write('old', 'draft', [{ key: FILE_ROW[0], value: null }])
  const again = storeOn(disk)
  await again.runLaunchMaintenance()
  expect(await textAt(again, 'old', FILE_ROW[0])).toBeNull()
  expect(await findAll(again, unnamed, [{ id: APP }])).toEqual({
    drafts: [],
    hasFailed: false,
    unopened: [],
    damaged: []
  })
})

const DAMAGED = new Uint8Array(40)
const [CHAT_FILE, FILE_FILE] = deviceStoreRows(ROOTS, 'old', 'draft', [CHAT_ROW[0], FILE_ROW[0]])
const KNOWN = [{ id: APP, name: 'Checkout' }]
/** What each file of a host's drafts holds, by its name. */
async function filesOf(disk: GenerationFileSystem, hostId: string) {
  const uri = hostDirectoryUri(ROOTS, 'draft', hostId)
  const files = new Map<string, Uint8Array | null>()
  for (const { name: bucket } of await disk.list(uri)) {
    for (const { name } of await disk.listFiles(`${uri}/${bucket}`)) {
      files.set(name, await disk.readBytes(`${uri}/${bucket}/${name}`))
    }
  }
  return files
}

it.each([
  ['its workspace is known', KNOWN, false],
  ['its key was read before', [], true],
  ['nothing is known of it', [], false]
])('keeps a draft that does not open and lists the others, when %s', async (_n, known, isSeen) => {
  const disk = createFakeGenerationFileSystem()
  await sealIn(storeOn(disk), 'old', [CHAT_ROW, FILE_ROW])
  const store = storeOn(disk)
  if (isSeen) {
    expect(await findAll(store, unnamed, known)).toMatchObject({ hasFailed: false, unopened: [] })
  }
  const whole = await disk.readBytes(CHAT_FILE!.uri)
  await disk.writeBytes(CHAT_FILE!.uri, DAMAGED)
  const before = await filesOf(disk, 'old')
  for (let round = 0; round < 2; round += 1) {
    const { drafts, hasFailed, unopened } = await findAll(store, unnamed, known)
    expect([drafts.map(({ text }) => text), hasFailed, unopened.length]).toEqual([
      ['edited'],
      false,
      1
    ])
  }
  expect(await filesOf(disk, 'old')).toEqual(before)
  await disk.writeBytes(CHAT_FILE!.uri, whole!)
  expect(await findAll(store, unnamed, known)).toMatchObject({
    drafts: [{ text: 'unsent' }, { text: 'edited' }],
    hasFailed: false,
    unopened: []
  })
})

it('lists the others while a file can not be read, and deletes nothing it could not check', async () => {
  const disk = createFakeGenerationFileSystem()
  await sealIn(storeOn(disk), 'old', [CHAT_ROW, NOTE_ROW, FILE_ROW])
  const { readBytes } = disk
  const store = storeOn(disk)
  const edit = (await findLostDrafts(store, unnamed)).find(({ text }) => text === 'edited')!
  const failing = async (uri: string) => {
    if (uri === FILE_FILE!.uri) {
      throw new Error('unreadable')
    }
    return readBytes(uri)
  }
  disk.readBytes = failing
  for (const opened of [store, storeOn(disk)]) {
    const { drafts, hasFailed, unopened } = await findAll(opened, unnamed, KNOWN)
    expect(drafts.map(({ text }) => text).sort()).toEqual(['a note', 'unsent'])
    expect([hasFailed, unopened]).toEqual([true, []])
  }
  expect(await edit.remove()).toBe('failed')
  disk.readBytes = readBytes
  expect(shown(await findLostDrafts(store, unnamed))).toHaveLength(3)
})

it('neither shows nor lists a draft file under another computer or another name', async () => {
  const disk = createFakeGenerationFileSystem()
  await sealIn(storeOn(disk), 'old', [CHAT_ROW, FILE_ROW])
  const sealed = (await disk.readBytes(CHAT_FILE!.uri))!
  await disk.delete(CHAT_FILE!.uri)
  const elsewhere = deviceStoreRows(ROOTS, 'older', 'draft', [CHAT_ROW[0]])[0]!
  const renamed = deviceStoreRows(ROOTS, 'old', 'draft', [COMMIT_ROW[0]])[0]!
  await disk.writeBytes(elsewhere.uri, sealed)
  await disk.writeBytes(renamed.uri, sealed)
  const store = storeOn(disk)
  expect(await textAt(store, 'older', CHAT_ROW[0])).toBeNull()
  expect(await textAt(store, 'old', COMMIT_ROW[0])).toBeNull()
  for (const known of [[], KNOWN]) {
    const both = { ...unnamed, mergedFrom: ['old', 'older'] }
    const { drafts, unopened } = await findAll(storeOn(disk), both, known)
    expect([drafts.map(({ text }) => text), unopened.length]).toEqual([['edited'], 2])
  }
  expect(await disk.readBytes(elsewhere.uri)).toEqual(sealed)
  expect(await disk.readBytes(renamed.uri)).toEqual(sealed)
})

it('says once that a draft is damaged, also after new text took its place', async () => {
  const disk = createFakeGenerationFileSystem()
  const store = storeOn(disk)
  await sealIn(store, 'old', [CHAT_ROW, FILE_ROW])
  await disk.writeBytes(CHAT_FILE!.uri, DAMAGED)
  const told = async (retried: readonly string[]) => {
    const { damaged, unopened } = await findAll(storeOn(disk), unnamed, KNOWN)
    const closed = JSON.parse(phone.storage.get(appKey('dismissedDraftDamage:v1')) ?? '[]')
    return splitDamage(damaged, unopened, new Set(retried), closed)
  }
  const { damaged: none, retryable } = await told([])
  expect([none, retryable.length]).toEqual([[], 1])
  expect(await told(retryable)).toEqual({ damaged: retryable, retryable: [] })
  await dismissDamage(retryable)
  expect(await told([])).toEqual({ damaged: [], retryable: [] })
  await sealIn(store, 'old', [CHAT_ROW])
  expect(await told([])).toEqual({ damaged: [], retryable: [] })

  await disk.writeBytes(FILE_FILE!.uri, DAMAGED)
  await sealIn(store, 'old', [FILE_ROW])
  expect(await told([])).toMatchObject({ damaged: [expect.any(String)], retryable: [] })
})

it('keeps a tab listed whose draft or list the page could not open this time', async () => {
  const scope = { hostId: 'old', worktreeId: GONE }
  const disk = createFakeGenerationFileSystem()
  const store = storeOn(disk)
  const listKey = markdownDraftIndexKey(scope)
  const tabKey = markdownTabDraftKey(scope, 'doc')
  await sealIn(store, 'old', [
    [listKey, [{ tabId: 'doc', title: 'Notes', relativePath: 'notes.md' }]],
    [tabKey, { content: '# Unsaved', baseHash: 'x', savedAt: 1 }]
  ])
  const native = grantsForRoute([{ pathname: '/tab', grants: ['native.store.rows'] }], '/tab')
  publishPageDeviceStore(
    createPageDeviceStore({
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the store reads only these grants of the session.
      getShellSession: () => ({ grants: { native } }) as never,
      nativeRequestRoom: () => 64,
      callNativeVerb: async (_verb: string, params: unknown) =>
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the store parses the result itself.
        ({ result: await serveDeviceStoreVerb(store, 'old', params) }) as never
    })
  )
  const { readBytes } = disk
  for (const key of [tabKey, listKey]) {
    const { uri } = deviceStoreRows(ROOTS, 'old', 'draft', [key])[0]!
    disk.readBytes = async (asked) => (asked === uri ? DAMAGED : readBytes(asked))
    const unread: string[] = []
    const found = await loadOrphanedMarkdownDrafts(scope, [], {
      onUnread: (tabId) => unread.push(tabId)
    })
    expect([found, unread]).toEqual(key === tabKey ? [[], ['doc']] : [undefined, []])
    // Whatever that began has ended.
    await new Promise((resolve) => setImmediate(resolve))
    await store.draftKeys('old')
    disk.readBytes = readBytes
    expect(await loadOrphanedMarkdownDrafts(scope, [])).toMatchObject([{ content: '# Unsaved' }])
  }
  publishPageDeviceStore(null)
})

it('asks an older page to read a draft again, not for good where that never opens', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  const disk = createFakeGenerationFileSystem()
  const store = storeOn(disk)
  await sealIn(store, 'old', [CHAT_ROW, FILE_ROW])
  const sealed = await disk.readBytes(FILE_FILE!.uri)
  // What a page that knows of no `unread` sends.
  const read = (...keys: string[]) =>
    serveDeviceStoreVerb(store, 'old', { action: 'read', table: 'draft', keys })
  const whole = await read(CHAT_ROW[0], FILE_ROW[0])
  expect(whole).toEqual({ values: [expect.any(String), expect.any(String)], deferred: [] })
  await disk.writeBytes(FILE_FILE!.uri, DAMAGED)
  const unavailable = { refusal: 'unavailable' }
  const retryFor = async (seconds: number) => {
    const answers: unknown[] = []
    for (let at = 0; at <= seconds; at += 10) {
      answers.push(await read(CHAT_ROW[0], FILE_ROW[0]))
      vi.setSystemTime(Date.now() + 10_000)
    }
    return answers
  }
  expect(await retryFor(20)).toEqual([unavailable, unavailable, unavailable])
  await disk.writeBytes(FILE_FILE!.uri, sealed!)
  expect(await read(CHAT_ROW[0], FILE_ROW[0])).toEqual(whole)
  await disk.writeBytes(FILE_FILE!.uri, DAMAGED)
  // A new wait each time it was open in between, or the page was gone.
  expect(await retryFor(20)).toEqual([unavailable, unavailable, unavailable])
  vi.setSystemTime(Date.now() + 3_600_000)
  const answers = await retryFor(30)
  expect(answers.slice(0, 3)).toEqual([unavailable, unavailable, unavailable])
  expect(answers[3]).toEqual({ values: [expect.any(String), null], deferred: [] })
  vi.useRealTimers()
})
