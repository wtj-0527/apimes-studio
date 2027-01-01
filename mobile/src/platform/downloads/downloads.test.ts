import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { RpcClientContextValue } from '../../transport/connection/rpc-client-context-contract'

const device = vi.hoisted(() => ({
  platform: 'android',
  state: 'active',
  lease: 'A',
  pending: false,
  change: () => {},
  stop: (_event: unknown) => {},
  files: new Set<string>(),
  ready: new Set<string>(),
  offline: false,
  writers: new Set<string>(),
  history: new Array<string>(),
  sheet: Promise.withResolvers<boolean>(),
  presented: Promise.withResolvers<void>(),
  notified: new Array<number>(),
  steps: new Array<number>(),
  sources: new Array<string | null>()
}))
vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return device.platform
    },
    Version: 35
  },
  AppState: {
    get currentState() {
      return device.state
    },
    addEventListener: (event: string, cb: () => void) => {
      if (event === 'change') {
        device.change = cb
      }
      return { remove() {} }
    }
  },
  DeviceEventEmitter: {
    addListener: (_: string, cb: typeof device.stop) => {
      device.stop = cb
      return { remove() {} }
    }
  }
}))
vi.mock('expo-modules-core', () => ({
  requireOptionalNativeModule: () => ({
    enabled: () => true,
    schedule: (...args: (string | null)[]) => {
      device.sources.push(args[5] ?? null)
      device.pending = true
      return true
    },
    attach: () => device.lease,
    progress: (_id: string, percent: number) => device.notified.push(percent) > 0,
    finish: () => {
      device.pending = false
    }
  })
}))
vi.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: async () => {},
  deactivateKeepAwake: async () => {}
}))
vi.mock('../../i18n/mobile-i18n', () => ({ translate: (_: string, s: string) => s }))
vi.mock('../../host-catalog/host-store', () => ({
  loadHostCatalog: async () => [
    { id: 'pc', profile: {}, publicKeyB64: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' }
  ]
}))
vi.mock('../file-sharing/save-android-attachment', () => ({
  saveAndroidAttachment: async () => undefined
}))
vi.mock('../../../modules/apimes-mobile-web-shell/src/index', () => ({
  shareDownload: () => {
    device.presented.resolve()
    return device.sheet.promise
  }
}))
vi.mock('./background-client', () => ({
  backgroundClient: async () => ({
    client: { name: 'background', getState: () => 'connected' },
    close() {}
  })
}))
vi.mock('./download-file', () => ({
  readyDownload: ({ id }: { id: string }) => (device.ready.has(id) ? { uri: id } : undefined),
  downloadKey: (_: string, request: { attachmentPath: string }) => request.attachmentPath,
  downloadRecord: (_: string, peer: string, request: { attachmentPath: string }) => ({
    hostId: 'pc',
    peer,
    request,
    id: request.attachmentPath,
    key: request.attachmentPath,
    dir: { exists: true, delete: () => device.files.delete(request.attachmentPath) }
  }),
  persist: ({ id }: { id: string }) => device.files.add(id),
  saveRequest: () => {},
  restore: () =>
    Array.from(device.files, (id) => ({
      id,
      key: id,
      hostId: 'pc',
      peer: 'Zmh6rfhivXdsj8GLjp-OIAiXFIVu4jOzkCpZHQ1fKSU',
      request: { attachmentPath: id },
      dir: { exists: true, delete: () => device.files.delete(id) }
    })),
  restoredProgress: () => ({ bytes: 25, total: 100 }),
  transfer: async (
    task: { id: string },
    client: { name: string },
    signal: AbortSignal,
    progress: (bytes: number, total: number) => void
  ) => {
    if (device.steps.length) {
      device.steps.forEach((percent) => progress(percent, percent < 0 ? 0 : 100))
      return { uri: task.id }
    }
    if (device.platform === 'ios') {
      device.ready.add(task.id)
      device.history.push(task.id)
      return { uri: task.id }
    }
    device.history.push(device.writers.size ? 'overlap' : client.name)
    device.writers.add(client.name)
    await new Promise<void>((resolve) =>
      signal.addEventListener('abort', () => resolve(), { once: true })
    )
    await Promise.resolve()
    device.writers.delete(client.name)
    signal.throwIfAborted()
  }
}))

const context: unknown = {
  getAllClients: () => [
    { hostId: 'pc', pairedPeerFingerprint: 'Zmh6rfhivXdsj8GLjp-OIAiXFIVu4jOzkCpZHQ1fKSU' }
  ],
  acquire() {},
  release() {},
  getExistingClient: () =>
    device.offline ? null : { name: 'foreground', getState: () => 'connected' }
}
const settle = () => new Promise<void>((resolve) => setImmediate(resolve))
let unmount: () => void
async function start() {
  const queue = await import('./downloads')
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Restored tasks only acquire, look up and release the fake client.
  unmount = queue.mountDownloads(context as RpcClientContextValue)
  await settle()
  return queue
}
async function change(state: string) {
  device.state = state
  device.change()
  await settle()
}
beforeEach(() => {
  vi.resetModules()
  device.platform = 'android'
  device.state = 'active'
  device.pending = false
  device.lease = 'A'
  device.ready.clear()
  device.offline = false
  device.sheet = Promise.withResolvers<boolean>()
  device.presented = Promise.withResolvers<void>()
  device.files.clear()
  device.files.add('one')
  device.history.length = 0
  device.notified.length = 0
  device.steps.length = 0
  device.sources.length = 0
  device.writers.clear()
})
afterEach(() => {
  unmount?.()
})

it('restores iOS automatically and holds the staged file through the activity completion', async () => {
  device.platform = 'ios'
  const queue = await start()
  await device.presented.promise
  await change('inactive')
  expect(device.files.has('one')).toBe(true)
  device.sheet.resolve(true)
  await settle()
  expect(device.files.size).toBe(0)
  expect(queue.currentDownload()).toBeUndefined()
})

it('keeps recovered Android files paused until resumed, re-arms after a system pause, and respects user stop', async () => {
  const queue = await start()
  expect(queue.downloadStatus('one')).toEqual({ bytes: 25, total: 100, state: 'paused' })
  expect(device.pending).toBe(false)
  void queue.enqueue('pc', { attachmentPath: 'one' }).promise.catch(() => undefined)
  await settle()
  const job = queue.runAndroidJob('one')
  await change('background')
  device.pending = false
  device.stop({ downloadId: 'one', lease: 'A', reason: 'paused' })
  await job
  await change('active')
  expect(device.pending).toBe(true)
  device.lease = 'B'
  const next = queue.runAndroidJob('one')
  await change('background')
  device.pending = false
  device.stop({ downloadId: 'one', lease: 'B', reason: 'user' })
  await next
  await change('active')
  expect(device.pending).toBe(false)
  expect(queue.downloadStatus('one')?.state).toBe('paused')
  expect(device.history).toEqual(['foreground', 'background', 'foreground', 'background'])
  expect(device.files.has('one')).toBe(true)
})
it('restarts after network constraints clear and ignores a late stop for the old lease', async () => {
  const queue = await start()
  void queue.enqueue('pc', { attachmentPath: 'one' }).promise.catch(() => undefined)
  await settle()
  const job = queue.runAndroidJob('one')
  await change('background')
  device.stop({ downloadId: 'one', lease: 'A', reason: 'network' })
  await job
  expect(queue.downloadStatus('one')?.state).toBe('waiting')
  device.lease = 'B'
  const next = queue.runAndroidJob('one')
  await settle()
  device.stop({ downloadId: 'one', lease: 'A', reason: 'user' })
  await settle()
  expect([...device.writers]).toEqual(['background'])
  await change('active')
  expect(device.history).toEqual(['foreground', 'background', 'background', 'foreground'])
  queue.cancelDownload('one')
  await next
  await settle()
  expect(device.files.size).toBe(0)
  expect(device.writers.size).toBe(0)
})
it('removing a pairing drops both the active partial and the queued one', async () => {
  device.files.add('two')
  const queue = await start()
  void queue.enqueue('pc', { attachmentPath: 'one' }).promise.catch(() => undefined)
  await settle()
  const { removeHostDownloads } = await import('./host-removal')
  removeHostDownloads('pc')
  await settle()
  expect(queue.currentDownload()).toBeUndefined()
  expect(device.files.size).toBe(0)
  expect(device.writers.size).toBe(0)
})

it('runs a new download past a paused head and cancels the displayed file only', async () => {
  const queue = await start()
  const added = queue.enqueue('pc', { attachmentPath: 'two' })
  const cancelled = added.promise.catch(() => 'cancelled')
  await settle()
  expect(device.history).toEqual(['foreground'])
  expect(queue.currentDownload()?.key).toBe('two')
  queue.cancelDownload(queue.currentDownload()!.key)
  expect(await cancelled).toBe('cancelled')
  expect([...device.files]).toEqual(['one'])
  expect(queue.currentDownload()?.key).toBe('one')
  expect(queue.downloadStatus('one')?.state).toBe('paused')
})

it('resumes a later file with its own background lease and keeps the first paused', async () => {
  device.files.add('two')
  const queue = await start()
  void queue.enqueue('pc', { attachmentPath: 'two' }).promise.catch(() => undefined)
  await settle()
  const job = queue.runAndroidJob('two')
  await change('background')
  expect(device.history).toEqual(['foreground', 'background'])
  expect(queue.currentDownload()?.key).toBe('two')
  expect(queue.downloadStatus('one')?.state).toBe('paused')
  queue.cancelDownload('two')
  await job
  await change('active')
  void queue
    .enqueue('pc', { attachmentPath: queue.currentDownload()!.key })
    .promise.catch(() => undefined)
  await settle()
  expect(queue.currentDownload()?.key).toBe('one')
  expect(device.history).toEqual(['foreground', 'background', 'foreground'])
})

it('keeps a dismissed iOS file across restart and shares it offline without fetching again', async () => {
  device.platform = 'ios'
  const queue = await start()
  await device.presented.promise
  device.sheet.resolve(false)
  await settle()
  device.sheet = Promise.withResolvers<boolean>()
  const second = queue.enqueue('pc', { attachmentPath: 'two' })
  await settle()
  expect(queue.currentDownload()?.key).toBe('two')
  device.sheet.resolve(true)
  await second.promise
  await settle()
  expect(queue.downloadStatus('one')?.state).toBe('paused')
  expect(device.files.has('one')).toBe(true)
  unmount()
  vi.resetModules()
  device.offline = true
  device.presented = Promise.withResolvers<void>()
  device.sheet = Promise.withResolvers<boolean>()
  const restored = await start()
  expect(restored.downloadStatus('one')?.state).toBe('paused')
  expect(await Promise.race([device.presented.promise, Promise.resolve('closed')])).toBe('closed')
  void restored.enqueue('pc', { attachmentPath: 'one' }).promise.catch(() => undefined)
  await device.presented.promise
  device.sheet.resolve(true)
  await settle()
  expect(device.history).toEqual(['one', 'two'])
  expect(device.files.size).toBe(0)
  expect(restored.currentDownload()).toBeUndefined()
})

it('notifies about once a second however fast the file arrives, and once more when it is whole', async () => {
  const queue = await start()
  device.steps.push(...Array.from({ length: 101 }, (_, percent) => percent))
  const job = queue.runAndroidJob('one')
  // Saving is faked and answers no location, which fails the download after its last notification.
  await queue.enqueue('pc', { attachmentPath: 'one' }).promise.catch(() => undefined)
  await job
  expect(device.notified).toEqual([0, 100])
})

it('tells the notification that a file of unknown size has no percent', async () => {
  const queue = await start()
  device.steps.push(-1)
  const job = queue.runAndroidJob('one')
  await queue.enqueue('pc', { attachmentPath: 'one' }).promise.catch(() => undefined)
  await job
  expect(new Set(device.notified)).toEqual(new Set([-1]))
})

it('gives a download saved without its chat the one it is resumed from', async () => {
  const queue = await start()
  const source = { paneKey: 'chat', itemId: 'item' }
  void queue.enqueue('pc', { attachmentPath: 'one', source }).promise.catch(() => undefined)
  await settle()
  expect(device.sources).toEqual([JSON.stringify({ ...source, hostId: 'pc' })])
})
