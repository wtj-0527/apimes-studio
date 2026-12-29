import type { BrowserWindow, IpcMainInvokeEvent } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'

const electron = vi.hoisted(() => ({
  getSources: vi.fn(async () => []),
  screenAccess: vi.fn(() => 'denied')
}))
vi.mock('electron', () => ({
  app: { on: vi.fn(), once: vi.fn(), focus: vi.fn() },
  BrowserWindow: {
    fromWebContents: vi.fn(() => ({ isFocused: () => true, isDestroyed: () => true }))
  },
  Notification: { isSupported: () => false },
  clipboard: {},
  ClipboardItem: class {},
  desktopCapturer: { getSources: electron.getSources },
  globalShortcut: {},
  ipcMain: { handle: vi.fn(), removeHandler: vi.fn() },
  nativeImage: {},
  nativeTheme: {},
  screen: { getAllDisplays: vi.fn(() => []) },
  shell: {},
  systemPreferences: { getMediaAccessStatus: electron.screenAccess }
}))

import { registerAppWindow, resetAppWindowRegistryForTests } from '../../window/app-window-registry'
import { answerScreenshotOffer, offerScreenshot } from '../../window/screenshot/screenshot-delivery'
import { registerScreenshotChannels } from './screenshot-ipc'
import { takeScreenshot } from '../../window/screenshot/screenshot-session'

function registerMainWindow(id: number): void {
  const window = {
    webContents: { id, once: () => {}, isDestroyed: () => false },
    once: () => {},
    isDestroyed: () => false
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the registry reads only these window members.
  registerAppWindow(window as unknown as BrowserWindow, { kind: 'main', restore: 'none' })
}

function eventFrom(id: number, frame: 'main' | 'child'): IpcMainInvokeEvent {
  const mainFrame = {}
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the trust check reads only these event members.
  return {
    senderFrame: frame === 'main' ? mainFrame : {},
    sender: {
      id,
      mainFrame,
      isDestroyed: () => false,
      getType: () => 'window',
      getURL: () => '',
      once: () => {},
      off: () => {}
    }
  } as unknown as IpcMainInvokeEvent
}

afterEach(() => {
  resetAppWindowRegistryForTests()
  vi.unstubAllEnvs()
  electron.getSources.mockClear()
})

describe('screenshot access', () => {
  it('refuses every channel to other pages and to frames inside the app window', async () => {
    const handlers = new Map<string, (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown>()
    registerScreenshotChannels({ handle: (channel, listener) => handlers.set(channel, listener) })
    registerMainWindow(1)
    expect([...handlers.keys()]).toEqual([
      'screenshot:capture',
      'screenshot:answerOffer',
      'screenshot:shortcutStatus'
    ])
    for (const handler of handlers.values()) {
      await expect(async () => handler(eventFrom(2, 'main'))).rejects.toThrow('Unauthorized')
      await expect(async () => handler(eventFrom(1, 'child'))).rejects.toThrow('Unauthorized')
    }
    expect(electron.getSources).not.toHaveBeenCalled()
  })

  it.runIf(process.platform === 'darwin')(
    'never reads screen pixels while macOS withholds Screen Recording',
    async () => {
      const result = await takeScreenshot({ signal: new AbortController().signal })
      expect(result).toEqual({ status: 'permission-needed' })
      // The one call only makes macOS list the app: a single pixel, never kept.
      expect(electron.getSources.mock.calls).toEqual([
        [{ types: ['screen'], thumbnailSize: { width: 1, height: 1 } }]
      ])
    }
  )

  it('hands an offered picture over once, and only to the window it was offered to', async () => {
    const png = new Uint8Array([1, 2, 3])
    const sent: string[] = []
    const accepted = offerScreenshot({ id: 1, send: (_channel, id: string) => sent.push(id) }, png)
    expect(answerScreenshotOffer({ id: 2 }, sent[0], true)).toBeNull()
    expect(answerScreenshotOffer({ id: 1 }, sent[0], true)).toBe(png)
    expect(answerScreenshotOffer({ id: 1 }, sent[0], true)).toBeNull()
    await expect(accepted).resolves.toBe(true)
  })
})
