// APIMes fork layer (docs/apimes/FORK.md): main-process copy that never passes through i18n (dialogs,
// notifications, the tray, menus, errors a renderer gets back from IPC) keeps upstream's word
// "Orca" so upstream merges stay clean. APIMes Studio rewrites it where it leaves the process, the
// way the CLI rewrites its output (apimes-cli-output-brand.ts) and i18n rewrites translated copy.
import { app, dialog, ipcMain, Menu, Notification, Tray } from 'electron'
import type { MenuItem, MenuItemConstructorOptions } from 'electron'
import { applyApimesBrand } from '../../shared/branding/apimes-brand'
import { brandResultReasons } from '../../shared/branding/apimes-app-sentences'
import { isApimesForkActive } from '../../shared/branding/apimes-fork-mode'

// Option fields a person reads. Paths (defaultPath) and filters keep their exact value.
const DIALOG_TEXT_FIELDS = [
  'title',
  'message',
  'detail',
  'checkboxLabel',
  'buttonLabel',
  'nameFieldLabel'
] as const

const DIALOG_METHODS = [
  'showMessageBox',
  'showMessageBoxSync',
  'showOpenDialog',
  'showOpenDialogSync',
  'showSaveDialog',
  'showSaveDialogSync'
] as const

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object') {
    return false
  }
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

// Also verbatim() marks, which only a brand rewrite removes.
function hasUpstreamName(value: unknown): value is string {
  return typeof value === 'string' && /Orca|orca|[\uFDD0\uFDD1]/.test(value)
}

// Notifications whose copy came translated (so already in the app's name) around what an agent or
// person wrote: show() leaves them as built.
const builtInAppName = new WeakSet<Notification>()

/** Exempts a notification built from translated copy and others' words from the show() rewrite. */
export function keepNotificationAsBuilt(notification: Notification): void {
  builtInAppName.add(notification)
}

/** Dialog options with their visible copy rebranded; a window or any other argument passes as is. */
export function brandDialogArgument(argument: unknown): unknown {
  if (!isPlainObject(argument)) {
    return argument
  }
  const copy: Record<string, unknown> = { ...argument }
  for (const field of DIALOG_TEXT_FIELDS) {
    const value = copy[field]
    if (hasUpstreamName(value)) {
      copy[field] = applyApimesBrand(value)
    }
  }
  if (Array.isArray(copy.buttons)) {
    copy.buttons = copy.buttons.map((b: unknown) => (hasUpstreamName(b) ? applyApimesBrand(b) : b))
  }
  return copy
}

function isMenuOptions(
  item: MenuItemConstructorOptions | MenuItem
): item is MenuItemConstructorOptions {
  return isPlainObject(item)
}

function brandMenuItem(item: MenuItemConstructorOptions): MenuItemConstructorOptions {
  const copy = { ...item }
  if (hasUpstreamName(copy.label)) {
    copy.label = applyApimesBrand(copy.label)
  }
  if (hasUpstreamName(copy.sublabel)) {
    copy.sublabel = applyApimesBrand(copy.sublabel)
  }
  if (hasUpstreamName(copy.toolTip)) {
    copy.toolTip = applyApimesBrand(copy.toolTip)
  }
  if (Array.isArray(copy.submenu)) {
    copy.submenu = brandMenuTemplate(copy.submenu)
  }
  return copy
}

/** A menu template with every label rebranded, submenus included; built MenuItems pass as is. */
export function brandMenuTemplate<T extends MenuItemConstructorOptions | MenuItem>(
  template: readonly T[]
): (T | MenuItemConstructorOptions)[] {
  return template.map((item) => (isMenuOptions(item) ? brandMenuItem(item) : item))
}

/** Rebrands a thrown error's message in place, so the renderer reads APIMes Studio's name. */
export function brandThrownError(error: unknown): unknown {
  if (error instanceof Error && hasUpstreamName(error.message)) {
    try {
      error.message = applyApimesBrand(error.message)
    } catch {
      // A frozen error keeps its message.
    }
  }
  return error
}

type IpcHandler = Parameters<typeof ipcMain.handle>[1]

function brandedIpcHandler(listener: IpcHandler): IpcHandler {
  return async (...args) => {
    try {
      return brandResultReasons(await listener(...args))
    } catch (error) {
      throw brandThrownError(error)
    }
  }
}

// Each dialog method has a window-first and an options-only overload; the wrapper forwards
// whichever the caller used, with only the options object rebranded.
type DialogDispatch = {
  apply(thisArg: unknown, args: unknown[]): unknown
}

let installed = false

/** Patches Electron's user-facing surfaces once, before any module registers a handler or menu. */
export function installApimesMainBrand(): void {
  if (installed || !isApimesForkActive()) {
    return
  }
  installed = true

  for (const method of DIALOG_METHODS) {
    const original: DialogDispatch = dialog[method]
    Reflect.set(dialog, method, (...args: unknown[]) =>
      original.apply(dialog, args.map(brandDialogArgument))
    )
  }
  const showErrorBox = dialog.showErrorBox
  dialog.showErrorBox = (title: string, content: string) =>
    showErrorBox.call(dialog, applyApimesBrand(title), applyApimesBrand(content))

  const buildFromTemplate = Menu.buildFromTemplate
  Menu.buildFromTemplate = (template) => buildFromTemplate.call(Menu, brandMenuTemplate(template))

  const setToolTip = Tray.prototype.setToolTip
  Tray.prototype.setToolTip = function (toolTip: string) {
    return setToolTip.call(this, applyApimesBrand(toolTip))
  }
  const setTitle = Tray.prototype.setTitle
  Tray.prototype.setTitle = function (title: string, options?: Parameters<typeof setTitle>[1]) {
    return setTitle.call(this, applyApimesBrand(title), options)
  }

  const show = Notification.prototype.show
  Notification.prototype.show = function () {
    if (builtInAppName.has(this)) {
      return show.call(this)
    }
    if (hasUpstreamName(this.title)) {
      this.title = applyApimesBrand(this.title)
    }
    if (hasUpstreamName(this.subtitle)) {
      this.subtitle = applyApimesBrand(this.subtitle)
    }
    if (hasUpstreamName(this.body)) {
      this.body = applyApimesBrand(this.body)
    }
    return show.call(this)
  }

  // Pushed events (update status, plugin and host changes) carry the same reasons results do.
  app.on('web-contents-created', (_event, contents) => {
    const send = contents.send
    contents.send = (channel, ...args) =>
      send.call(contents, channel, ...args.map((arg: unknown) => brandResultReasons(arg)))
  })

  const handle = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = (channel, listener) => handle(channel, brandedIpcHandler(listener))
  const handleOnce = ipcMain.handleOnce.bind(ipcMain)
  ipcMain.handleOnce = (channel, listener) => handleOnce(channel, brandedIpcHandler(listener))
}
