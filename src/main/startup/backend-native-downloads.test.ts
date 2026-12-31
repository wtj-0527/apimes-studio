import { EventEmitter } from 'node:events'
import * as fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, win32 } from 'node:path'
import { Readable } from 'node:stream'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const { appPaths, copyFault, ipcHandles, showSaveDialog, windowBySender } = vi.hoisted(() => {
  const copyFault: { run: (() => Promise<never>) | null } = { run: null }
  return {
    copyFault,
    appPaths: new Map<string, string>(),
    ipcHandles: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
    showSaveDialog: vi.fn(),
    windowBySender: new Map<object, object>()
  }
})

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: (name: string) => appPaths.get(name) ?? join(tmpdir(), `orca-native-dl-${name}`),
    getAppPath: () => process.cwd(),
    getVersion: () => '1.0.0-test',
    on: vi.fn(),
    once: vi.fn(),
    removeListener: vi.fn(),
    quit: vi.fn()
  },
  BrowserWindow: {
    fromWebContents: (sender: object) => windowBySender.get(sender) ?? null,
    getAllWindows: () => []
  },
  dialog: { showSaveDialog },
  ipcMain: {
    handle: vi.fn((channel: string, listener: (event: unknown, ...args: unknown[]) => unknown) => {
      ipcHandles.set(channel, listener)
    }),
    removeHandler: vi.fn((channel: string) => {
      ipcHandles.delete(channel)
    }),
    on: vi.fn(),
    removeAllListeners: vi.fn()
  },
  powerMonitor: { on: vi.fn(), off: vi.fn() },
  powerSaveBlocker: { start: vi.fn(() => 1), stop: vi.fn(), isStarted: vi.fn(() => false) },
  systemPreferences: { subscribeNotification: vi.fn(() => 1), unsubscribeNotification: vi.fn() }
}))

vi.mock('../orca-profiles/profile-storage-paths', async (importOriginal) => ({
  ...(await importOriginal<typeof ProfileStoragePaths>()),
  getProfileUserDataPath: () => appPaths.get('userData')
}))

// A copy's source can fail while it is read.
vi.mock('../filesystem/asar-transparent-fs', async (importOriginal) => {
  const original = await importOriginal<typeof AsarTransparentFs>()
  return {
    ...original,
    open: async (...args: Parameters<typeof original.open>) => {
      const handle = await original.open(...args)
      const fault = copyFault.run
      return fault && args[1] !== 'wx'
        ? Object.assign(handle, {
            createReadStream: () =>
              Readable.from(
                (async function* () {
                  yield Buffer.from('by')
                  await fault()
                })()
              )
          })
        : handle
    }
  }
})

import type * as AsarTransparentFs from '../filesystem/asar-transparent-fs'
import type * as ProfileStoragePaths from '../orca-profiles/profile-storage-paths'
import { createDetachedNativeSettingsProjection } from '../core-desktop/native-settings-projection'
import { chatOriginalImagePath } from '../ipc/filesystem/downloads/chat-original-images'
import { registerBackendNativeIpc } from './backend-native-ipc'

function makeSender(id: number) {
  const emitter = new EventEmitter()
  let destroyed = false
  const sender = {
    id,
    isDestroyed: () => destroyed,
    on: emitter.on.bind(emitter),
    once: emitter.once.bind(emitter),
    off: emitter.off.bind(emitter),
    removeListener: emitter.removeListener.bind(emitter),
    emitEvent: (ev: 'destroyed' | 'did-navigate') => {
      if (ev === 'destroyed') {
        destroyed = true
      }
      emitter.emit(ev)
    }
  }
  windowBySender.set(sender, { id })
  return { sender, event: { sender } }
}

let root: string
let dispose: (() => void) | null = null

beforeEach(async () => {
  root = await fs.mkdtemp(join(tmpdir(), 'orca-backend-dl-'))
  ipcHandles.clear()
  copyFault.run = null
  showSaveDialog.mockReset()
  windowBySender.clear()
  const userData = join(root, 'userdata')
  await fs.mkdir(userData, { recursive: true })
  appPaths.set('userData', userData).set('downloads', join(root, 'downloads'))
  dispose = registerBackendNativeIpc({
    nativeSettings: createDetachedNativeSettingsProjection(root),
    canonicalUserDataPath: userData,
    profileUserDataPath: userData,
    homePath: root
  })
})

afterEach(async () => {
  dispose?.()
  dispose = null
  await fs.rm(root, { recursive: true, force: true })
})

it('preserves existing files and removes temp files when a backend-mode download is cut off', async () => {
  const outDir = join(root, 'downloads')
  await fs.mkdir(outDir, { recursive: true })
  const existing = join(outDir, 'existing.bin')
  await fs.writeFile(existing, 'OLD-COMPLETE', 'utf8')

  const wDialog = makeSender(10)
  const pendingDialog = Promise.withResolvers<{ canceled: boolean; filePath?: string }>()
  showSaveDialog.mockReturnValueOnce(pendingDialog.promise)
  const startedWhileClosing = ipcHandles.get('fs:startDownloadedFile')!(wDialog.event, {
    suggestedName: 'existing.bin'
  })
  await vi.waitFor(() => expect(showSaveDialog).toHaveBeenCalledTimes(1))
  wDialog.sender.emitEvent('destroyed')
  pendingDialog.resolve({ canceled: false, filePath: existing })
  expect(await startedWhileClosing).toEqual({ canceled: true })

  for (const [idx, cutoff] of ['close', 'reload', 'cancel', 'dispose'].entries()) {
    const w = makeSender(20 + idx)
    showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: existing })
    const started = await ipcHandles.get('fs:startDownloadedFile')!(w.event, {
      suggestedName: 'existing.bin'
    })
    if (
      typeof started !== 'object' ||
      started === null ||
      !('canceled' in started) ||
      started.canceled !== false ||
      !('transferId' in started) ||
      typeof started.transferId !== 'string'
    ) {
      throw new Error('Expected transferId from fs:startDownloadedFile')
    }
    await ipcHandles.get('fs:appendDownloadedFileChunk')!(w.event, {
      transferId: started.transferId,
      contentBase64: Buffer.from('partial-chunk').toString('base64')
    })

    if (cutoff === 'close') {
      w.sender.emitEvent('destroyed')
    } else if (cutoff === 'reload') {
      w.sender.emitEvent('did-navigate')
    } else if (cutoff === 'cancel') {
      await ipcHandles.get('fs:cancelDownloadedFile')!(w.event, { transferId: started.transferId })
    } else {
      dispose?.()
      dispose = null
    }

    await vi.waitFor(async () => {
      expect(await fs.readdir(outDir)).toEqual(['existing.bin'])
    })
  }
  expect(await fs.readFile(existing, 'utf8')).toBe('OLD-COMPLETE')
})

it('starts the save dialog in Downloads, then in the last picked folder while it exists', async () => {
  const picked = join(root, 'client visits')
  await fs.mkdir(picked)
  await fs.mkdir(join(root, 'downloads'))
  const { event } = makeSender(40)
  const save = () =>
    ipcHandles.get('fs:startDownloadedFile')!(event, { suggestedName: 'visit.pdf' })
  const offered = () => showSaveDialog.mock.lastCall?.[1].defaultPath

  showSaveDialog.mockResolvedValueOnce({ canceled: true, filePath: '' })
  expect(await save()).toEqual({ canceled: true })
  expect(offered()).toBe(join(root, 'downloads', 'visit.pdf'))

  showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: join(picked, 'renamed.pdf') })
  expect(await save()).toMatchObject({
    canceled: false,
    destinationPath: join(picked, 'renamed.pdf')
  })
  expect(offered()).toBe(join(root, 'downloads', 'visit.pdf'))

  showSaveDialog.mockResolvedValue({ canceled: true, filePath: '' })
  await save()
  expect(offered()).toBe(join(picked, 'visit.pdf'))

  await fs.rm(picked, { recursive: true, force: true })
  await save()
  expect(offered()).toBe(join(root, 'downloads', 'visit.pdf'))
})

it('saves an edited chat document with its images, and leaves nothing behind when it is not saved', async () => {
  const folder = join(root, 'agent-session-attachments', '0b6f2c1e-1a2b-4c3d-8e9f-0a1b2c3d4e5f')
  const outDir = join(root, '客户 资料')
  await fs.mkdir(folder, { recursive: true })
  await fs.mkdir(outDir)
  const original = join(folder, 'notes.md')
  const image = join(folder, '截图 1.png')
  const sent = join(folder, 'sent.png')
  await fs.writeFile(original, 'as sent ![](sent.png)')
  await fs.writeFile(image, 'NEW')
  await fs.writeFile(sent, 'SENT')
  await fs.writeFile(join(outDir, 'sent.png'), 'someone else')
  const { event } = makeSender(50)
  const invoke = (channel: string, args: object) => ipcHandles.get(channel)!(event, args)
  const start = async () => {
    showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: join(outDir, 'copy.md') })
    const started = await invoke('fs:startDownloadedFile', {
      suggestedName: 'notes.md',
      besideImages: [image, sent, original, join(folder, 'gone.png'), join(outDir, 'sent.png')]
    })
    expect(started).toMatchObject({
      canceled: false,
      besideNames: { [image]: '截图 1.png', [sent]: 'sent copy.png' }
    })
    if (typeof started !== 'object' || !started || !('transferId' in started)) {
      throw new Error('the save did not start')
    }
    return { transferId: started.transferId }
  }
  const saved = async () => (await fs.readdir(outDir)).sort()

  await invoke('fs:cancelDownloadedFile', await start())
  expect(await saved()).toEqual(['sent.png'])

  // Saving again reuses the images the first save wrote.
  for (const text of ['first', 'second']) {
    const { transferId } = await start()
    await invoke('fs:appendDownloadedFileChunk', { transferId, contentBase64: btoa(text) })
    await invoke('fs:finishDownloadedFile', { transferId })
    expect(await saved()).toEqual(['copy.md', 'sent copy.png', 'sent.png', '截图 1.png'])
    expect(await fs.readFile(join(outDir, 'copy.md'), 'utf8')).toBe(text)
  }
  expect(await fs.readFile(join(outDir, 'sent.png'), 'utf8')).toBe('someone else')
  expect(await fs.readFile(join(outDir, '截图 1.png'), 'utf8')).toBe('NEW')
})

const CHAT_FOLDER = ['agent-session-attachments', '0b6f2c1e-1a2b-4c3d-8e9f-0a1b2c3d4e5f']

it('keeps the images another save relies on, and any the user changed, when a save is undone', async () => {
  const folder = join(root, ...CHAT_FOLDER)
  const outDir = join(root, 'saved')
  await fs.mkdir(folder, { recursive: true })
  await fs.mkdir(outDir)
  const images = ['a.png', 'b.png', 'c.png'].map((name) => join(folder, name))
  for (const image of images) {
    await fs.writeFile(image, `bytes of ${basename(image)}`)
  }
  const { event } = makeSender(60)
  const invoke = (channel: string, args: object) => ipcHandles.get(channel)!(event, args)
  const start = async (name: string) => {
    showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: join(outDir, name) })
    const started = await invoke('fs:startDownloadedFile', {
      suggestedName: 'notes.md',
      besideImages: images
    })
    if (typeof started !== 'object' || !started || !('transferId' in started)) {
      throw new Error('the save did not start')
    }
    return {
      transferId: started.transferId,
      names: Object.values(('besideNames' in started && started.besideNames) || {}).map(String)
    }
  }
  const first = await start('A.md')
  const second = await start('B.md')
  await invoke('fs:finishDownloadedFile', { transferId: second.transferId })

  // While the first save waits, the user edits one of its images and replaces another.
  await fs.writeFile(join(outDir, first.names[1]!), 'edited by the user')
  await fs.rm(join(outDir, first.names[2]!))
  await fs.writeFile(join(outDir, first.names[2]!), 'bytes of c.png')
  await fs.writeFile(join(outDir, 'A.md'), 'saved by another app')
  await expect(
    invoke('fs:finishDownloadedFile', { transferId: first.transferId })
  ).rejects.toThrow()

  const left = await Promise.all(
    second.names.map((name) => fs.readFile(join(outDir, name), 'utf8').catch(() => 'missing'))
  )
  expect(left).toEqual(['bytes of a.png', 'bytes of b.png', 'bytes of c.png'])
  expect((await fs.readdir(outDir)).sort()).toEqual(
    [...second.names, 'b.png', 'c.png', 'A.md', 'B.md'].sort()
  )
  expect(await fs.readFile(join(outDir, 'b.png'), 'utf8')).toBe('edited by the user')
  expect(await fs.readFile(join(outDir, 'A.md'), 'utf8')).toBe('saved by another app')
})

it("keeps another app's file when copying an image to its name fails partway", async () => {
  const folder = join(root, ...CHAT_FOLDER)
  const outDir = join(root, 'saved')
  await fs.mkdir(folder, { recursive: true })
  await fs.mkdir(outDir)
  await fs.writeFile(join(folder, 'a.png'), 'bytes')
  const { event } = makeSender(70)
  showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: join(outDir, 'copy.md') })
  copyFault.run = async () => {
    await fs.writeFile(join(outDir, 'theirs'), 'theirs')
    await fs.rename(join(outDir, 'theirs'), join(outDir, 'a.png'))
    throw Object.assign(new Error('disk full'), { code: 'ENOSPC' })
  }
  await expect(
    ipcHandles.get('fs:startDownloadedFile')!(event, {
      suggestedName: 'notes.md',
      besideImages: [join(folder, 'a.png')]
    })
  ).rejects.toThrow('disk full')
  expect(await fs.readdir(outDir)).toEqual(['a.png'])
  expect(await fs.readFile(join(outDir, 'a.png'), 'utf8')).toBe('theirs')
})

it("knows a chat's file by the store it is in, whatever its database or the path's letters", async () => {
  const { event } = makeSender(80)
  const isStored = (filePath: string) =>
    ipcHandles.get('fs:isChatAttachmentStoreFile')!(event, { filePath })
  const fileIn = async (state: string) => {
    const folder = join(state, ...CHAT_FOLDER)
    await fs.mkdir(folder, { recursive: true })
    await fs.writeFile(join(folder, 'notes.md'), 'as sent')
    return join(folder, 'notes.md')
  }
  // This app's own store, whose databases are not back yet.
  const own = await fileIn(join(root, 'userdata'))
  expect(await isStored(own)).toBe(true)
  await fs.symlink(join(root, 'userdata', CHAT_FOLDER[0]!), join(root, 'linked'), 'junction')
  expect(await isStored(join(root, 'linked', CHAT_FOLDER[1]!, 'notes.md'))).toBe(true)

  // A folder that only has the store's name, until a chat database is beside it.
  const other = await fileIn(join(root, 'project'))
  expect(await isStored(other)).toBe(false)
  await fs.writeFile(join(root, 'project', 'agent-session-domain.db'), '')
  expect(await isStored(other)).toBe(true)

  const inOtherLetters = own.replace(CHAT_FOLDER[0]!, 'Agent-Session-Attachments')
  const ignoresCase = await fs.stat(inOtherLetters).then(Boolean, () => false)
  // The same file where letters' case is ignored; elsewhere nothing is there, which can't be told.
  expect(await isStored(inOtherLetters)).toBe(true)
  await fs.mkdir(dirname(inOtherLetters), { recursive: true })
  await fs.writeFile(inOtherLetters, 'mine')
  // Where case counts, that is now a folder of its own, not the store.
  expect(await isStored(inOtherLetters)).toBe(ignoresCase)
  expect(await isStored(own)).toBe(true)
})

it('finds the images of a chat document from the paths a Windows page names', () => {
  const store = 'agent-session-attachments/0b6f2c1e-1a2b-4c3d-8e9f-0a1b2c3d4e5f'
  const at = (path: string) => chatOriginalImagePath(path, win32)
  const back = store.replaceAll('/', '\\')
  expect(at(`C:/Users/me/${store}/图 1.png`)).toBe(`C:\\Users\\me\\${back}\\图 1.png`)
  expect(at(`//server/share/${store}/a.png`)).toBe(`\\\\server\\share\\${back}\\a.png`)
  expect(at(`C:/Users/me/${store}/../a.png`)).toBeNull()
  expect(at(`${store}/a.png`)).toBeNull()
  expect(at('C:/Users/me/a.png')).toBeNull()
})
