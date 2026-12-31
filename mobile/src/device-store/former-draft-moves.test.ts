import { expect, it, vi } from 'vitest'
import { createFakeGenerationFileSystem } from '../mobile-web-shell/generations/generation-file-system-fake'
import type { GenerationFileSystem } from '../mobile-web-shell/generations/generation-store-file-system'
import { createDeviceStore } from './device-store'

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
const storeOn = (fileSystem: GenerationFileSystem) =>
  createDeviceStore({
    fileSystem,
    roots: { cache: 'file:///cache', draft: 'file:///draft' },
    keychain: { read: async () => 'ab'.repeat(32), write: async () => {} },
    loadPairedHostIds: async () => ['new', 'old-host'],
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
