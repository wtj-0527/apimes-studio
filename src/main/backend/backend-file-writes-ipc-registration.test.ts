import { MessageChannel, type MessagePort } from 'node:worker_threads'
import * as fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type { BigIntStats } from 'node:fs'

vi.mock('electron', () => {
  throw new Error('Backend file write handlers loaded Electron')
})
vi.mock('../window/app-window-routing', () => {
  throw new Error('Backend file write handlers loaded desktop window routing')
})
vi.mock('../filesystem/watcher-process/parcel-watcher-process', () => ({
  disposeWatcherProcessAndWait: async () => {}
}))

const importFault = vi.hoisted(() => {
  const fault: { duringRead: (() => Promise<void>) | null; lastChunk: string; hardLinks: boolean } =
    { duringRead: null, lastChunk: '', hardLinks: true }
  // Whether looking a file up by its path reports no ID, as some volumes do.
  // Files still being written whose path reports an old size, as network shares can; null when off.
  const oldSizes: { oldSizeWhileOpen: Set<string> | null } = { oldSizeWhileOpen: null }
  return Object.assign(fault, { noPathIds: false }, oldSizes)
})
const withoutId = (stats: BigIntStats): BigIntStats =>
  importFault.noPathIds ? Object.assign(stats, { dev: 0n, ino: 0n }) : stats
vi.mock('node:fs/promises', async (importOriginal) => {
  const original = await importOriginal<typeof fs>()
  return {
    ...original,
    lstat: async (path: string, options?: { bigint: true }) =>
      options?.bigint
        ? withoutId(await original.lstat(path, { bigint: true }))
        : original.lstat(path),
    link: async (...args: Parameters<typeof original.link>) => {
      if (!importFault.hardLinks) {
        throw Object.assign(new Error('no hard links here'), { code: 'ENOTSUP' })
      }
      await original.link(...args)
    }
  }
})
// Something else happens while an imported file named slow.* is being read.
vi.mock('../filesystem/asar-transparent-fs', async (importOriginal) => {
  const original = await importOriginal<typeof AsarTransparentFs>()
  return {
    ...original,
    lstatBigInt: async (path: string) => {
      const stats = withoutId(await original.lstatBigInt(path))
      return importFault.oldSizeWhileOpen?.has(path) ? Object.assign(stats, { size: 0n }) : stats
    },
    open: async (...args: Parameters<typeof original.open>) => {
      const handle = await original.open(...args)
      const { duringRead, oldSizeWhileOpen } = importFault
      if (oldSizeWhileOpen && args[1] === 'wx') {
        const path = String(args[0])
        const close = handle.close.bind(handle)
        oldSizeWhileOpen.add(path)
        return Object.assign(handle, {
          close: async () => {
            await close()
            oldSizeWhileOpen.delete(path)
          }
        })
      }
      return duringRead && args[1] !== 'wx' && String(args[0]).includes('slow.')
        ? Object.assign(handle, {
            // Not a stream: that would read ahead of the copy's writes.
            async *createReadStream() {
              yield Buffer.from('half')
              await duringRead()
              if (importFault.lastChunk) {
                yield Buffer.from(importFault.lastChunk)
                throw new Error('source went away')
              }
            }
          })
        : handle
    }
  }
})

import type * as AsarTransparentFs from '../filesystem/asar-transparent-fs'
import * as env from '#shared/app-lifecycle/app-environment'
import {
  BACKEND_RUNTIME_CONTROL_INVOKE_METHOD,
  BackendRuntimeControlInvokeParamsSchema,
  isBackendRuntimeControlInvokeChannel
} from '#shared/backend/backend-control-lane'
import { BackendPortRpc, type BackendPort } from '#shared/backend/backend-port-rpc'
import * as rt from '#shared/backend/backend-runtime-contract'
import * as localDiskReplace from '../filesystem/local-file-io/local-disk-bytes-replace'
import {
  closeTestStores,
  createStore,
  makeRepo,
  testState
} from '../persistence/persistence-test-harness'
import { createBackendCoreIpcHost } from './backend-core-ipc-host'
import { registerBackendFilesystemIpcHandlers } from './backend-filesystem-ipc-registration'
import { createDesktopBackendEnvironment } from './node-service-environment'

const LINK_TYPE = process.platform === 'win32' ? 'junction' : 'dir'
const wrapPort = (port: MessagePort): BackendPort => ({
  postMessage: (m) => port.postMessage(m),
  onMessage: (fn) => (port.on('message', fn), () => port.off('message', fn)),
  onClose: (fn) => (port.on('close', fn), () => port.off('close', fn)),
  close: () => port.close()
})

let activeClose: (() => Promise<void>) | null = null
const closeActive = async (): Promise<void> => {
  const close = activeClose
  activeClose = null
  await close?.()
}
const previousEnv = env.hasAppEnvironment() ? env.getAppEnvironment() : null

async function openBackend(
  prefix: string,
  opts?: {
    beforeEditorSave?: (path: string) => Promise<((saved: string) => void) | null>
    onHostAction?: (params: rt.BackendRuntimeCoreIpcHostParams) => Promise<unknown>
  }
) {
  const dir = await fs.realpath(await fs.mkdtemp(join(tmpdir(), prefix)))
  const [repoDir, userDataDir] = ['repo', 'userdata'].map((n) => join(dir, n))
  await Promise.all([repoDir, userDataDir].map((d) => fs.mkdir(d, { recursive: true })))
  testState.dir = dir
  const store = createStore()
  store.addRepo(makeRepo({ id: prefix, path: repoDir }))
  env.setAppEnvironment(
    createDesktopBackendEnvironment({
      protocol: 1,
      requiredCapabilities: ['runtime'],
      services: ['runtime'],
      build: '1.0.0',
      paths: { userData: userDataDir },
      appPath: dir,
      isPackaged: false
    }).environment
  )

  const { port1, port2 } = new MessageChannel()
  const hostActions: rt.BackendRuntimeCoreIpcHostParams[] = []
  let backendRpc!: BackendPortRpc
  const sig = () => new AbortController().signal
  const callHost = (params: rt.BackendRuntimeCoreIpcHostParams) =>
    backendRpc.call(rt.BACKEND_RUNTIME_CORE_IPC_HOST_METHOD, params, sig())
  const coreHost = createBackendCoreIpcHost()
  const disposeFs = registerBackendFilesystemIpcHandlers({
    registrar: coreHost.registrar,
    store,
    callHost,
    runtime: {
      parts: {
        chatHost: { ensureStructuredAgentSessionHost: async () => {} },
        host: { accounts: { getCommitMessageAgentEnvironment: () => undefined } },
        workspaces: { beforeEditorSave: opts?.beforeEditorSave ?? (async () => null) }
      }
    }
  })
  backendRpc = new BackendPortRpc(wrapPort(port2), 'be-writes', async (method, params, s) => {
    if (
      method === rt.BACKEND_RUNTIME_CORE_IPC_INVOKE_METHOD ||
      method === BACKEND_RUNTIME_CONTROL_INVOKE_METHOD
    ) {
      const schema =
        method === rt.BACKEND_RUNTIME_CORE_IPC_INVOKE_METHOD
          ? rt.BackendRuntimeCoreIpcInvokeParamsSchema
          : BackendRuntimeControlInvokeParamsSchema
      return coreHost.invoke(schema.parse(params), s)
    }
    const { senderId } = rt.BackendRuntimeCleanupConnectionParamsSchema.parse(params)
    if (senderId !== undefined) {
      coreHost.cleanupSender(senderId)
    }
    return null
  })
  const mainRpc = new BackendPortRpc(wrapPort(port1), 'main-writes', async (_method, params) => {
    const parsed = rt.BackendRuntimeCoreIpcHostParamsSchema.parse(params)
    hostActions.push(parsed)
    return opts?.onHostAction ? opts.onHostAction(parsed) : null
  })
  const invoke = (
    channel: string,
    senderId: number,
    args: unknown[],
    senderWindow?: { kind: 'main'; windowKey: string }
  ) =>
    mainRpc.call(
      isBackendRuntimeControlInvokeChannel(channel)
        ? BACKEND_RUNTIME_CONTROL_INVOKE_METHOD
        : rt.BACKEND_RUNTIME_CORE_IPC_INVOKE_METHOD,
      { channel, args, senderId, ...(senderWindow ? { senderWindow } : {}) },
      sig()
    )
  activeClose = async () => {
    await disposeFs()
    coreHost.dispose()
    mainRpc.close()
    backendRpc.close()
    await closeTestStores()
    await fs.rm(dir, { recursive: true, force: true })
  }
  return {
    dir,
    repoDir,
    hostActions,
    invoke,
    stopBackendPort: () => backendRpc.close(),
    cleanupSender: (senderId: number) =>
      mainRpc.call(
        rt.BACKEND_RUNTIME_CLEANUP_CONNECTION_METHOD,
        { connectionId: `desktop-renderer:${senderId}:1`, senderId },
        sig()
      )
  }
}

afterEach(async () => {
  await closeActive()
  if (previousEnv) {
    env.setAppEnvironment(previousEnv)
  }
  vi.restoreAllMocks()
})

it('finishes a save when its window closes right after and never reports success when the backend stops mid-write', async () => {
  // Window closes right after invoking fs:writeFile: save finishes fully on disk once.
  const saveStarted = Promise.withResolvers<void>()
  const saveRelease = Promise.withResolvers<void>()
  const recorded: string[] = []
  const closeBackend = await openBackend('writes-close-', {
    beforeEditorSave: async () => {
      saveStarted.resolve()
      await saveRelease.promise
      return (saved) => void recorded.push(saved)
    }
  })
  const notePath = join(closeBackend.repoDir, 'notes.md')
  await fs.writeFile(notePath, 'before\n', 'utf8')
  const pendingSave = closeBackend.invoke('fs:writeFile', 21, [
    { filePath: notePath, content: 'after-close\n' }
  ])
  await saveStarted.promise
  await closeBackend.cleanupSender(21)
  saveRelease.resolve()
  await expect(pendingSave).resolves.toEqual({ ok: true })
  expect(await fs.readFile(notePath, 'utf8')).toBe('after-close\n')
  expect(recorded).toEqual(['after-close\n'])
  await closeActive()

  // Backend port stops mid-save before atomic rename: rejects, keeps old bytes intact, never retries.
  const stopSaveGate = {
    started: Promise.withResolvers<void>(),
    release: Promise.withResolvers<void>()
  }
  const stopSave = await openBackend('writes-stop-save-')
  try {
    const target = join(stopSave.repoDir, 'doc.bin')
    await fs.writeFile(target, Buffer.from('OLD-COMPLETE'))
    const realReplace = localDiskReplace.replaceLocalFileBytesIfUnchanged
    const spy = vi
      .spyOn(localDiskReplace, 'replaceLocalFileBytesIfUnchanged')
      .mockImplementationOnce((p, writeTemp, pre) =>
        realReplace(
          p,
          async (tmp, o) => (
            await writeTemp(tmp, o),
            stopSaveGate.started.resolve(),
            await stopSaveGate.release.promise
          ),
          pre
        )
      )
    const call = stopSave.invoke('fs:writeFileBytes', 31, [
      { filePath: target, bytes: new Uint8Array([9, 9, 9]), diskPrecondition: {} }
    ])
    await stopSaveGate.started.promise
    stopSave.stopBackendPort()
    await expect(call).rejects.toThrow(/disconnected/i)
    expect(await fs.readFile(target, 'utf8')).toBe('OLD-COMPLETE')
    expect(spy).toHaveBeenCalledTimes(1)
  } finally {
    stopSaveGate.release.resolve()
    await closeActive()
  }

  // Backend port stops mid-trash: rejects, leaves file untouched, sends only one host trash op.
  const stopDeleteGate = {
    started: Promise.withResolvers<void>(),
    release: Promise.withResolvers<void>()
  }
  const stopDelete = await openBackend('writes-stop-delete-', {
    onHostAction: async (a) => {
      if (a.op === 'trash') {
        stopDeleteGate.started.resolve()
        await stopDeleteGate.release.promise
      }
      return null
    }
  })
  try {
    const victim = join(stopDelete.repoDir, 'victim.txt')
    await fs.writeFile(victim, 'keep-or-trash', 'utf8')
    const call = stopDelete.invoke('fs:deletePath', 34, [{ targetPath: victim }])
    await stopDeleteGate.started.promise
    stopDelete.stopBackendPort()
    await expect(call).rejects.toThrow(/disconnected/i)
    expect(stopDelete.hostActions.filter((a) => a.op === 'trash')).toHaveLength(1)
    expect(await fs.readFile(victim, 'utf8')).toBe('keep-or-trash')
  } finally {
    stopDeleteGate.release.resolve()
  }
})

it('refuses outside-root paths, escaping symlinks, and untrusted drops over real ports', async () => {
  const f = await openBackend('writes-boundaries-')
  const insideFile = join(f.repoDir, 'ok.txt')
  const outsideDir = join(f.dir, 'outside')
  const outsideFile = join(outsideDir, 'secret.txt')
  await fs.mkdir(outsideDir, { recursive: true })
  await Promise.all([
    fs.writeFile(insideFile, 'v0\n', 'utf8'),
    fs.writeFile(outsideFile, 'nope\n', 'utf8'),
    fs.symlink(outsideDir, join(f.repoDir, 'escape'), LINK_TYPE)
  ])

  await expect(
    f.invoke('fs:writeFile', 11, [{ filePath: insideFile, content: 'v1\n' }])
  ).resolves.toEqual({ ok: true })
  for (const bad of [outsideFile, join(f.repoDir, 'escape', 'secret.txt')]) {
    await expect(f.invoke('fs:writeFile', 11, [{ filePath: bad, content: 'x' }])).rejects.toThrow(
      'Access denied'
    )
  }
  expect(await fs.readFile(outsideFile, 'utf8')).toBe('nope\n')

  await expect(
    f.invoke('fs:importExternalPaths', 11, [{ sourcePaths: [insideFile], destDir: outsideDir }])
  ).rejects.toThrow('Access denied')

  await expect(
    f.invoke('fs:prepareDroppedPaths', 41, [{ paths: [insideFile], consumer: 'agent' }])
  ).rejects.toThrow('Dropped paths must come from a full app window')
  await expect(f.invoke('fs:storeLocalChatImage', 41, [insideFile, 5_000])).rejects.toThrow(
    'Chat images must come from a full app window'
  )

  const fullWindow = { kind: 'main' as const, windowKey: 'main' }
  await expect(
    f.invoke('fs:prepareDroppedPaths', 42, [{ paths: [insideFile], consumer: 'agent' }], fullWindow)
  ).resolves.toEqual({ paths: [insideFile], failures: [] })
  await expect(
    f.invoke(
      'fs:storeLocalChatImage',
      42,
      ['../../../../../../../outside-rel/pic.png', 5_000],
      fullWindow
    )
  ).resolves.toEqual({ ok: false, reason: 'permission-denied' })
})

it.each([
  ['with hard links', true],
  ['without hard links', false]
])("keeps another app's files when an import fails partway, %s", async (_volume, hardLinks) => {
  const f = await openBackend('orca-import-fault-')
  const source = join(f.dir, 'source')
  await fs.mkdir(join(source, 'album', 'sub'), { recursive: true })
  for (const name of ['slow.png', 'album/a.txt', 'album/b.txt', 'album/sub/slow.png']) {
    await fs.writeFile(join(source, name), 'original')
  }
  const saveTheirs = async (path: string): Promise<void> => {
    await fs.writeFile(join(f.dir, 'theirs'), 'theirs')
    await fs.rename(join(f.dir, 'theirs'), path)
  }
  const importSource = (name: string) =>
    f.invoke('fs:importExternalPaths', 11, [
      { sourcePaths: [join(source, name)], destDir: f.repoDir }
    ])
  importFault.hardLinks = hardLinks
  try {
    importFault.duringRead = async () => {
      await saveTheirs(join(f.repoDir, 'slow.png'))
      throw new Error('source went away')
    }
    expect(await importSource('slow.png')).toMatchObject({
      results: [{ status: 'failed', reason: expect.stringContaining('source went away') }]
    })
    expect(await fs.readdir(f.repoDir)).toEqual(['slow.png'])
    expect(await fs.readFile(join(f.repoDir, 'slow.png'), 'utf8')).toBe('theirs')

    const album = join(f.repoDir, 'album')
    importFault.duringRead = async () => {
      await saveTheirs(join(album, 'a.txt'))
      await saveTheirs(join(album, 'sub', 'slow.png'))
      throw new Error('source went away')
    }
    expect(await importSource('album')).toMatchObject({ results: [{ status: 'failed' }] })
    expect((await fs.readdir(album, { recursive: true })).sort()).toEqual([
      'a.txt',
      'sub',
      join('sub', 'slow.png')
    ])
    expect(await fs.readFile(join(album, 'a.txt'), 'utf8')).toBe('theirs')
    expect(await fs.readFile(join(album, 'sub', 'slow.png'), 'utf8')).toBe('theirs')

    // Nobody else involved: a failed import leaves nothing.
    await fs.rm(album, { recursive: true })
    importFault.duringRead = async () => {
      throw new Error('source went away')
    }
    await importSource('album')
    expect(await fs.readdir(f.repoDir)).toEqual(['slow.png'])

    // As long as ours: only the file's ID, or its time when written in place, tells them apart.
    importFault.duringRead = async () => {
      await fs.writeFile(join(f.dir, 'theirs'), 'REPLACED')
      const { atime, mtime } = await fs.stat(join(album, 'a.txt'))
      await fs.utimes(join(f.dir, 'theirs'), atime, mtime)
      await fs.rename(join(f.dir, 'theirs'), join(album, 'a.txt'))
      await fs.writeFile(join(album, 'b.txt'), 'REWRITES')
      await fs.writeFile(join(album, 'sub', 'slow.png'), 'HALF')
      throw new Error('source went away')
    }
    const result = await importSource('album')
    const left = ['a.txt', 'b.txt', join('sub', 'slow.png')].map((name) =>
      fs.readFile(join(album, name), 'utf8')
    )
    expect(await Promise.all(left)).toEqual(['REPLACED', 'REWRITES', 'HALF'])
    expect(result).toMatchObject({
      results: [{ status: 'failed', reason: expect.stringContaining(`may be left at ${album}`) }]
    })
  } finally {
    Object.assign(importFault, { duringRead: null, hardLinks: true })
  }
})

it('imports under the next free name when another app takes the name during the copy', async () => {
  const f = await openBackend('orca-import-name-')
  const source = join(f.dir, 'slow.png')
  await fs.writeFile(source, 'half')
  importFault.duringRead = () => fs.writeFile(join(f.repoDir, 'slow.png'), 'theirs')
  try {
    expect(
      await f.invoke('fs:importExternalPaths', 11, [{ sourcePaths: [source], destDir: f.repoDir }])
    ).toMatchObject({
      results: [{ status: 'imported', destPath: join(f.repoDir, 'slow copy.png'), renamed: true }]
    })
  } finally {
    importFault.duringRead = null
  }
  expect((await fs.readdir(f.repoDir)).sort()).toEqual(['slow copy.png', 'slow.png'])
  expect(await fs.readFile(join(f.repoDir, 'slow.png'), 'utf8')).toBe('theirs')
  expect(await fs.readFile(join(f.repoDir, 'slow copy.png'), 'utf8')).toBe('half')
})

it("never reports another app's file as imported, nor places or removes one at a temporary name", async () => {
  const f = await openBackend('orca-import-swap-')
  const source = join(f.dir, 'slow.png')
  await fs.writeFile(source, 'half')
  const importSlow = () =>
    f.invoke('fs:importExternalPaths', 11, [{ sourcePaths: [source], destDir: f.repoDir }])
  const replace = async (name: string): Promise<void> => {
    await fs.writeFile(join(f.dir, 'theirs'), 'them')
    await fs.rename(join(f.dir, 'theirs'), join(f.repoDir, name))
  }
  const replaced = {
    results: [{ status: 'failed', reason: expect.stringContaining('Another app changed') }]
  }
  try {
    importFault.hardLinks = false
    importFault.duringRead = () => replace('slow.png')
    expect(await importSlow()).toMatchObject(replaced)
    expect(await fs.readdir(f.repoDir)).toEqual(['slow.png'])
    expect(await fs.readFile(join(f.repoDir, 'slow.png'), 'utf8')).toBe('them')
    await fs.rm(join(f.repoDir, 'slow.png'))

    importFault.hardLinks = true
    importFault.duringRead = async () => replace((await fs.readdir(f.repoDir))[0]!)
    expect(await importSlow()).toMatchObject(replaced)
    const [staged, ...others] = await fs.readdir(f.repoDir)
    expect(others).toEqual([])
    expect(staged).toMatch(/\.import$/)
    expect(await fs.readFile(join(f.repoDir, staged!), 'utf8')).toBe('them')
  } finally {
    Object.assign(importFault, { duringRead: null, hardLinks: true })
  }
})

const changedByAnotherApp = {
  results: [{ status: 'failed', reason: expect.stringContaining('Another app changed') }]
}

it('keeps a file another app appends to between two writes of a failing import', async () => {
  const f = await openBackend('orca-import-append-')
  const album = join(f.dir, 'album')
  await fs.mkdir(album)
  await fs.writeFile(join(album, 'slow.txt'), 'half')
  const imported = join(f.repoDir, 'album', 'slow.txt')
  try {
    importFault.lastChunk = '!'
    importFault.duringRead = () => fs.appendFile(imported, 'OTHER')
    const result = await f.invoke('fs:importExternalPaths', 11, [
      { sourcePaths: [album], destDir: f.repoDir }
    ])
    expect(await fs.readFile(imported, 'utf8')).toBe('half!THER')
    expect(result).toMatchObject(changedByAnotherApp)
  } finally {
    Object.assign(importFault, { duringRead: null, lastChunk: '' })
  }
})

it.each([
  ['its final name', false, /^slow\.png$/],
  ['its temporary name', true, /\.import$/]
])("doesn't report a file rewritten at %s as imported", async (_name, hardLinks, leftName) => {
  const f = await openBackend('orca-import-rewrite-')
  const source = join(f.dir, 'slow.png')
  await fs.writeFile(source, 'half')
  try {
    importFault.hardLinks = hardLinks
    importFault.duringRead = async () =>
      fs.writeFile(join(f.repoDir, (await fs.readdir(f.repoDir))[0]!), 'unrelated')
    expect(
      await f.invoke('fs:importExternalPaths', 11, [{ sourcePaths: [source], destDir: f.repoDir }])
    ).toMatchObject(changedByAnotherApp)
  } finally {
    Object.assign(importFault, { duringRead: null, hardLinks: true })
  }
  const left = await fs.readdir(f.repoDir)
  expect(left).toEqual([expect.stringMatching(leftName)])
  expect(await fs.readFile(join(f.repoDir, left[0]!), 'utf8')).toBe('unrelated')
})

it.each([
  ['with hard links', true],
  ['without hard links', false]
])(
  'imports, and deletes nothing on failure, when paths report no file ID, %s',
  async (_volume, hardLinks) => {
    const f = await openBackend('orca-import-no-id-')
    const source = join(f.dir, 'source')
    await fs.mkdir(join(source, 'album'), { recursive: true })
    await fs.writeFile(join(source, 'a.png'), 'picture')
    await fs.writeFile(join(source, 'album', 'slow.txt'), 'half')
    const run = (name: string) =>
      f.invoke('fs:importExternalPaths', 11, [
        { sourcePaths: [join(source, name)], destDir: f.repoDir }
      ])
    try {
      Object.assign(importFault, { noPathIds: true, hardLinks })
      expect(await run('a.png')).toMatchObject({
        results: [{ status: 'imported', destPath: join(f.repoDir, 'a.png') }]
      })
      expect(await fs.readFile(join(f.repoDir, 'a.png'), 'utf8')).toBe('picture')
      expect(await fs.readdir(f.repoDir)).toEqual(['a.png'])

      importFault.duringRead = async () => {
        throw new Error('source went away')
      }
      expect(await run('album')).toMatchObject({ results: [{ status: 'failed' }] })
      expect(await fs.readFile(join(f.repoDir, 'album', 'slow.txt'), 'utf8')).toBe('half')
      expect((await fs.readdir(f.repoDir)).sort()).toEqual(['a.png', 'album'])
    } finally {
      Object.assign(importFault, { duringRead: null, noPathIds: false, hardLinks: true })
    }
  }
)

it.each([
  ['with hard links', true],
  ['without hard links', false]
])(
  'imports when the path reports an old size until the file is closed, %s',
  async (_volume, hardLinks) => {
    const f = await openBackend('orca-import-old-size-')
    const source = join(f.dir, 'a.png')
    await fs.writeFile(source, 'picture')
    try {
      Object.assign(importFault, { oldSizeWhileOpen: new Set<string>(), hardLinks })
      expect(
        await f.invoke('fs:importExternalPaths', 11, [
          { sourcePaths: [source], destDir: f.repoDir }
        ])
      ).toMatchObject({ results: [{ status: 'imported', destPath: join(f.repoDir, 'a.png') }] })
    } finally {
      Object.assign(importFault, { oldSizeWhileOpen: null, hardLinks: true })
    }
    expect(await fs.readdir(f.repoDir)).toEqual(['a.png'])
    expect(await fs.readFile(join(f.repoDir, 'a.png'), 'utf8')).toBe('picture')
  }
)
