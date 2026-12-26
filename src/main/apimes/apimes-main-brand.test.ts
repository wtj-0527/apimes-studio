import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setApimesUpstreamTestMode } from '../../shared/branding/apimes-fork-mode'

const calls = vi.hoisted(() => {
  const messageBox: unknown[][] = []
  const errorBox: unknown[][] = []
  const menus: unknown[] = []
  const tooltips: unknown[] = []
  const shown: Record<string, unknown>[] = []
  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  const created: ((event: unknown, contents: unknown) => void)[] = []
  return { messageBox, errorBox, menus, tooltips, shown, handlers, created }
})

vi.mock('electron', () => {
  class Tray {
    setToolTip(text: string): void {
      calls.tooltips.push(text)
    }
    setTitle(text: string): void {
      calls.tooltips.push(text)
    }
  }
  class Notification {
    title: string
    body: string
    constructor(options: { title: string; body: string }) {
      this.title = options.title
      this.body = options.body
    }
    show(): void {
      calls.shown.push({ title: this.title, body: this.body })
    }
  }
  return {
    app: {
      on: (_name: string, listener: (event: unknown, contents: unknown) => void) =>
        calls.created.push(listener)
    },
    dialog: {
      showMessageBox: (...args: unknown[]) => {
        calls.messageBox.push(args)
        return Promise.resolve({ response: 0 })
      },
      showMessageBoxSync: (...args: unknown[]) => calls.messageBox.push(args),
      showOpenDialog: (...args: unknown[]) => calls.messageBox.push(args),
      showOpenDialogSync: (...args: unknown[]) => calls.messageBox.push(args),
      showSaveDialog: (...args: unknown[]) => calls.messageBox.push(args),
      showSaveDialogSync: (...args: unknown[]) => calls.messageBox.push(args),
      showErrorBox: (...args: unknown[]) => calls.errorBox.push(args)
    },
    Menu: {
      buildFromTemplate: (template: unknown) => {
        calls.menus.push(template)
        return template
      }
    },
    Tray,
    Notification,
    ipcMain: {
      handle: (channel: string, listener: (...args: unknown[]) => unknown) => {
        calls.handlers.set(channel, listener)
      },
      handleOnce: (channel: string, listener: (...args: unknown[]) => unknown) => {
        calls.handlers.set(channel, listener)
      }
    }
  }
})

beforeEach(() => setApimesUpstreamTestMode(false))
afterEach(() => setApimesUpstreamTestMode(true))

describe('APIMes main-process copy', () => {
  it('rebrands dialogs, menus, the tray, notifications and IPC errors', async () => {
    const electron = await import('electron')
    const { brandDialogArgument, installApimesMainBrand } = await import('./apimes-main-brand')
    installApimesMainBrand()
    installApimesMainBrand() // once only

    const win = new (class BrowserWindow {})()
    expect(brandDialogArgument(win)).toBe(win)
    await electron.dialog.showMessageBox({
      title: 'Orca',
      message: 'Restart Orca to finish the update.',
      detail: 'Saved in ~/.orca',
      buttons: ['Restart Orca', 'Later'],
      defaultId: 0
    })
    expect(calls.messageBox[0][0]).toEqual({
      title: 'APIMes',
      message: 'Restart APIMes to finish the update.',
      detail: 'Saved in ~/.apimes-studio',
      buttons: ['Restart APIMes', 'Later'],
      defaultId: 0
    })
    electron.dialog.showOpenDialogSync({
      title: 'Choose a folder for Orca',
      defaultPath: '/Users/a/Orca'
    })
    expect(calls.messageBox[1][0]).toEqual({
      title: 'Choose a folder for APIMes',
      defaultPath: '/Users/a/Orca'
    })
    electron.dialog.showErrorBox('Orca could not start', 'Reinstall Orca.')
    expect(calls.errorBox[0]).toEqual(['APIMes could not start', 'Reinstall APIMes.'])

    electron.Menu.buildFromTemplate([
      { label: 'Open Orca', toolTip: 'Show Orca' },
      { label: 'More', submenu: [{ label: 'Quit Orca' }, { type: 'separator' }] },
      { role: 'quit' }
    ])
    expect(calls.menus[0]).toEqual([
      { label: 'Open APIMes', toolTip: 'Show APIMes' },
      { label: 'More', submenu: [{ label: 'Quit APIMes' }, { type: 'separator' }] },
      { role: 'quit' }
    ])

    new electron.Tray('').setToolTip('Orca')
    expect(calls.tooltips).toEqual(['APIMes'])

    new electron.Notification({
      title: 'Orca notifications are on',
      body: 'Orca will tell you when an agent waits.'
    }).show()
    expect(calls.shown).toEqual([
      {
        title: 'APIMes notifications are on',
        body: 'APIMes will tell you when an agent waits.'
      }
    ])

    electron.ipcMain.handle('x', () => {
      throw new Error('Update Orca on that host, then retry.')
    })
    electron.ipcMain.handle('y', () => 'Orca stays in results')
    await expect(calls.handlers.get('x')!({})).rejects.toThrow(
      'Update APIMes on that host, then retry.'
    )
    await expect(calls.handlers.get('y')!({})).resolves.toBe('Orca stays in results')

    const lost = { reason: "The worker's chat was closed in Orca" }
    const branded = { reason: "The worker's chat was closed in APIMes" }
    electron.ipcMain.handle('z', () => lost)
    await expect(calls.handlers.get('z')!({})).resolves.toEqual(branded)
    const sent: unknown[][] = []
    const contents = { send: (...args: unknown[]) => sent.push(args) }
    calls.created[0]?.({}, contents)
    contents.send('worker:lost', lost)
    expect(sent).toEqual([['worker:lost', branded]])
  })
})
