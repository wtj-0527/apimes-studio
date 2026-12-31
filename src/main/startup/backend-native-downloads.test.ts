import { EventEmitter } from 'node:events'
import * as fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const { appPaths, ipcHandles, showSaveDialog, windowBySender } = vi.hoisted(() => ({
  appPaths: new Map<string, string>(),
  ipcHandles: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
  showSaveDialog: vi.fn(),
  windowBySender: new Map<object, object>()
}))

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

import { createDetachedNativeSettingsProjection } from '../core-desktop/native-settings-projection'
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

  await invoke('fs:removeChatOriginalImages', {
    originalPath: original,
    images: [image, sent, original, join(outDir, 'sent.png')]
  })
  expect((await fs.readdir(folder)).sort()).toEqual(['notes.md', 'sent.png'])
  expect(await fs.readFile(original, 'utf8')).toBe('as sent ![](sent.png)')
  expect(await saved()).toContain('sent.png')
})
