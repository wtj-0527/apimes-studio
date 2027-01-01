import { expect, it, vi } from 'vitest'
import { createFakeGenerationFileSystem } from '../mobile-web-shell/generations/generation-file-system-fake'
import type { GenerationFileSystem } from '../mobile-web-shell/generations/generation-store-file-system'
import { createDeviceStore } from './device-store'
import { deviceStoreRows, hostDirectoryUri } from './device-store-files'

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) }
}))
vi.mock('expo-file-system', () => ({}))
vi.mock('expo-secure-store', () => ({ WHEN_UNLOCKED_THIS_DEVICE_ONLY: 1 }))
vi.mock('@react-native-async-storage/async-storage', () => ({ default: {} }))

const FORMER: Readonly<Record<string, string[]>> = {
  new: ['old-host'],
  newer: ['new', 'old-host']
}
const ROOTS = { cache: 'file:///cache', draft: 'file:///draft' }
const storeOn = (fileSystem: GenerationFileSystem, paired = ['new', 'old-host']) =>
  createDeviceStore({
    fileSystem,
    roots: ROOTS,
    keychain: { read: async () => 'ab'.repeat(32), write: async () => {} },
    loadPairedHostIds: async () => paired,
    formerHostIds: async (hostId) => FORMER[hostId] ?? []
  })

const PLACE = { old: 'draft:fileEdit:w:old-host::a.ts', new: 'draft:fileEdit:w:new::a.ts' }
/** Whether a disk that fails from its nth change on got that far. */
function failingFrom(at: number, disk: GenerationFileSystem) {
  let left = at
  const step = () => {
    left -= 1
    if (left < 0) {
      throw new Error('power loss')
    }
  }
  const { writeBytes, moveFile, delete: remove } = disk
  Object.assign(disk, {
    writeBytes: async (...args: Parameters<typeof writeBytes>) => (step(), writeBytes(...args)),
    moveFile: async (...args: Parameters<typeof moveFile>) => (step(), moveFile(...args)),
    delete: async (...args: Parameters<typeof remove>) => (step(), remove(...args))
  })
  return {
    isReached: () => left < 0,
    mend: () => Object.assign(disk, { writeBytes, moveFile, delete: remove })
  }
}

it('brings a sealed draft over once, wherever that is cut off', async () => {
  let steps = 0
  for (let isReached = true; isReached; steps += 1) {
    const disk = createFakeGenerationFileSystem()
    const store = storeOn(disk)
    await store.write('old-host', 'draft', [{ key: PLACE.old, value: 'b2xk' }])
    const power = failingFrom(steps, disk)
    await store.read('new', 'draft', [PLACE.new])
    isReached = power.isReached()
    power.mend()
    const again = storeOn(disk)
    const read = async () => {
      const result = await again.read('new', 'draft', [PLACE.new])
      return result.status === 'ok' ? result.values[0] : result.status
    }
    expect([steps, await read()]).toEqual([steps, 'b2xk'])
    for (const value of ['bmV3', null]) {
      expect(await again.write('new', 'draft', [{ key: PLACE.new, value }])).toEqual({
        written: true
      })
      expect([steps, await read()]).toEqual([steps, value])
    }
  }
  expect(steps).toBeGreaterThan(4)
})

it('leaves both sealed drafts of one place as they are', async () => {
  const store = storeOn(createFakeGenerationFileSystem())
  const read = async (hostId: string, key: string) => {
    const result = await store.read(hostId, 'draft', [key])
    return result.status === 'ok' ? result.values[0] : result.status
  }
  // Home lists a chat's, so it never moves; nothing lists a file's, which comes once its place is empty.
  for (const [value, chat, file] of [
    ['bmV3', 'bmV3', 'bmV3'],
    [null, null, 'b2xk']
  ]) {
    await store.write('old-host', 'draft', [
      { key: 'draft:chat:w:', value: 'b2xk' },
      { key: PLACE.old, value: 'b2xk' }
    ])
    await store.write('new', 'draft', [
      { key: 'draft:chat:w:', value: value! },
      { key: PLACE.new, value: value! }
    ])
    expect(await read('new', 'draft:chat:w:')).toBe(chat)
    expect(await read('old-host', 'draft:chat:w:')).toBe('b2xk')
    expect(await read('new', PLACE.new)).toBe(file)
  }
})

it('keeps an old draft that only says the same as one typed in the new place', async () => {
  const store = storeOn(createFakeGenerationFileSystem())
  await store.write('old-host', 'draft', [{ key: PLACE.old, value: 'c2FtZQ==' }])
  await store.write('new', 'draft', [{ key: PLACE.new, value: 'c2FtZQ==' }])
  await store.write('new', 'draft', [{ key: PLACE.new, value: 'bmV3' }])
  expect(await store.read('old-host', 'draft', [PLACE.old])).toEqual({
    status: 'ok',
    values: ['c2FtZQ==']
  })
})

it('does not bring back a cleared draft whose move was cut off before a second merge', async () => {
  const place = 'draft:fileEdit:w:newer::a.ts'
  let steps = 0
  for (let isReached = true; isReached; steps += 1) {
    const disk = createFakeGenerationFileSystem()
    const store = storeOn(disk)
    await store.write('old-host', 'draft', [{ key: PLACE.old, value: 'b2xk' }])
    const power = failingFrom(steps, disk)
    await store.read('new', 'draft', [PLACE.new])
    isReached = power.isReached()
    power.mend()
    const again = storeOn(disk)
    const read = () => again.read('newer', 'draft', [place])
    expect([steps, await read()]).toEqual([steps, { status: 'ok', values: ['b2xk'] }])
    await again.write('newer', 'draft', [{ key: place, value: null }])
    expect([steps, await read()]).toEqual([steps, { status: 'ok', values: [null] }])
  }
  expect(steps).toBeGreaterThan(4)
})

const DAMAGED = new Uint8Array(40)
const fileOf = (hostId: string, key: string) => deviceStoreRows(ROOTS, hostId, 'draft', [key])[0]!
/** The other files beside a draft's own. */
async function besides(disk: GenerationFileSystem, uri: string) {
  const bucket = uri.slice(0, uri.lastIndexOf('/'))
  const others = (await disk.listFiles(bucket)).filter(({ name }) => !uri.endsWith(`/${name}`))
  return Promise.all(others.map(({ name }) => disk.readBytes(`${bucket}/${name}`)))
}

it.each([
  ['uri', 'bmV3'],
  ['uri', null],
  ['unkeyedUri', 'bmV3'],
  ['unkeyedUri', null]
] as const)(
  'takes no draft into a place whose own does not open, and keeps that one (%s, then %s)',
  async (at, value) => {
    const disk = createFakeGenerationFileSystem()
    const store = storeOn(disk)
    const row = fileOf('new', PLACE.new)
    await store.write('old-host', 'draft', [{ key: PLACE.old, value: 'b2xk' }])
    await disk.writeBytes(row[at]!, DAMAGED)
    const nothing = { status: 'ok', values: [null], unread: [PLACE.new] }
    expect(await store.read('new', 'draft', [PLACE.new])).toEqual(nothing)
    expect(await disk.readBytes(row[at]!)).toEqual(DAMAGED)
    expect(await store.write('new', 'draft', [{ key: PLACE.new, value }])).toEqual({
      written: true
    })
    expect(await besides(disk, row.uri)).toEqual([DAMAGED])
    // A place that was cleared is empty, so the older one comes into it.
    expect(await storeOn(disk).read('new', 'draft', [PLACE.new])).toEqual({
      status: 'ok',
      values: [value ?? 'b2xk']
    })
    expect(await besides(disk, row.uri)).toEqual([DAMAGED])
  }
)

it('keeps a draft that was read wrong when new text is typed over it', async () => {
  const disk = createFakeGenerationFileSystem()
  const store = storeOn(disk)
  const { uri } = fileOf('new', PLACE.new)
  await store.write('new', 'draft', [{ key: PLACE.new, value: 'b2xk' }])
  const whole = await disk.readBytes(uri)
  const { readBytes } = disk
  disk.readBytes = async (asked) => (asked === uri ? DAMAGED : readBytes(asked))
  expect(await store.read('new', 'draft', [PLACE.new])).toMatchObject({ values: [null] })
  disk.readBytes = readBytes
  await store.write('new', 'draft', [{ key: PLACE.new, value: 'bmV3' }])
  expect(await besides(disk, uri)).toEqual([whole])
  expect(await store.read('new', 'draft', [PLACE.new])).toEqual({ status: 'ok', values: ['bmV3'] })
})

it('leaves an old draft that does not open where it is', async () => {
  const disk = createFakeGenerationFileSystem()
  const store = storeOn(disk)
  const { uri } = fileOf('old-host', PLACE.old)
  await disk.writeBytes(uri, DAMAGED)
  expect(await store.read('new', 'draft', [PLACE.new])).toEqual({ status: 'ok', values: [null] })
  await store.write('new', 'draft', [{ key: PLACE.new, value: 'bmV3' }])
  expect(await disk.readBytes(uri)).toEqual(DAMAGED)
})

it.each(['removed', 'left behind by a removal that was cut off'])(
  'deletes what does not open, and what was set aside, with a computer that is %s',
  async (how) => {
    const disk = createFakeGenerationFileSystem()
    const store = storeOn(disk)
    for (const [hostId, key] of [
      ['new', PLACE.new],
      ['old-host', PLACE.old]
    ] as const) {
      const { uri } = fileOf(hostId, key)
      await disk.writeBytes(uri, DAMAGED)
      await store.write(hostId, 'draft', [{ key, value: 'bmV3' }])
      expect(await besides(disk, uri)).toEqual([DAMAGED])
      await disk.writeBytes(uri, DAMAGED)
    }
    await (how === 'removed'
      ? Promise.all(['new', 'old-host'].map((hostId) => store.wipeHost(hostId)))
      : storeOn(disk, []).runLaunchMaintenance())
    for (const hostId of ['new', 'old-host']) {
      expect(await disk.list(hostDirectoryUri(ROOTS, 'draft', hostId))).toEqual([])
    }
  }
)

it('keeps only the latest of what is set aside in one place', async () => {
  const disk = createFakeGenerationFileSystem()
  const store = storeOn(disk)
  const { uri } = fileOf('new', PLACE.new)
  for (const fill of [1, 2, 3]) {
    await disk.writeBytes(uri, new Uint8Array(40).fill(fill))
    await store.write('new', 'draft', [{ key: PLACE.new, value: 'bmV3' }])
  }
  expect(await besides(disk, uri)).toEqual([new Uint8Array(40).fill(3)])
})

const LARGE = 'QUJD'.repeat(130_000)
const large = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, at) => ({ key: `draft:chat:w:${from + at}`, value: LARGE }))
/** The store once it knows all that is on the disk. */
async function counted(disk: GenerationFileSystem) {
  const store = storeOn(disk)
  await store.runLaunchMaintenance()
  return (key: string, value: string | null) => store.write('new', 'draft', [{ key, value }])
}

it('counts what is set aside at once, so a restart leaves room for what had room', async () => {
  const disk = createFakeGenerationFileSystem()
  await storeOn(disk).write('new', 'draft', large(0, 43))
  const { uri } = fileOf('new', 'draft:chat:w:0')
  await disk.writeBytes(uri, new Uint8Array(390_000))
  const write = await counted(disk)
  // Both don't fit, so the one that is there stays.
  expect(await write('draft:chat:w:0', LARGE)).toEqual({ written: false, refusal: 'over-cap' })
  expect(await besides(disk, uri)).toEqual([])
  expect(await write('draft:chat:w:1', null)).toEqual({ written: true })
  expect(await write('draft:chat:w:0', LARGE)).toEqual({ written: true })
  expect(await write('draft:chat:w:99', LARGE)).toEqual({ written: false, refusal: 'over-cap' })
  const later = await counted(disk)
  expect(await later('draft:chat:w:0', LARGE)).toEqual({ written: true })
  expect(await later('draft:chat:w:new', 'bmV3')).toEqual({ written: true })
})

it('lets a draft shrink, stay as long or go while there is too much', async () => {
  const disk = createFakeGenerationFileSystem()
  await storeOn(disk).write('new', 'draft', large(0, 46))
  const write = await counted(disk)
  expect(await write('draft:chat:w:new', 'bmV3')).toEqual({ written: false, refusal: 'over-cap' })
  expect(await write('draft:chat:w:0', LARGE)).toEqual({ written: true })
  expect(await write('draft:chat:w:0', 'bmV3')).toEqual({ written: true })
  expect(await write('draft:chat:w:1', null)).toEqual({ written: true })
})

it('counts what is there before it sets a copy aside, where the start has not yet', async () => {
  const disk = createFakeGenerationFileSystem()
  await storeOn(disk).write('new', 'draft', large(0, 43))
  const { uri } = fileOf('new', 'draft:chat:w:0')
  const whole = await disk.readBytes(uri)
  const store = storeOn(disk)
  const { readBytes } = disk
  disk.readBytes = async (asked) => (asked === uri ? DAMAGED : readBytes(asked))
  await store.read('new', 'draft', ['draft:chat:w:0'])
  disk.readBytes = readBytes
  const results = await Promise.all([
    store.write('new', 'draft', [{ key: 'draft:chat:w:0', value: LARGE }]),
    // Asked for later, so it must not land under the one before it.
    store.write('new', 'draft', [{ key: 'draft:chat:w:1', value: null }]),
    store.write('new', 'draft', [{ key: 'draft:chat:w:0', value: 'bmV3' }])
  ])
  expect(results).toEqual([
    { written: false, refusal: 'over-cap' },
    { written: true },
    { written: true }
  ])
  expect(await besides(disk, uri)).toEqual([whole])
  expect(await store.read('new', 'draft', ['draft:chat:w:0'])).toMatchObject({ values: ['bmV3'] })
})

it('takes no draft for a computer that was removed, from a write before or after', async () => {
  const disk = createFakeGenerationFileSystem()
  const paired = ['new', 'old-host']
  const store = storeOn(disk, paired)
  const write = (value: string) => store.write('new', 'draft', [{ key: PLACE.new, value }])
  paired.shift()
  const running = write('b2xk')
  const wiped = store.wipeHost('new')
  const late = write('bmV3')
  await wiped
  expect([await running, await late, await write('bmV3')]).toEqual([
    { written: true },
    { written: false, refusal: 'unavailable' },
    { written: false, refusal: 'unavailable' }
  ])
  expect(await disk.list(hostDirectoryUri(ROOTS, 'draft', 'new'))).toEqual([])
  paired.push('new')
  expect(await write('bmV3')).toEqual({ written: true })
})
