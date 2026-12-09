// Mes fork layer (docs/mes/FORK.md): main-process copy that never passes through i18n (dialogs,
// notifications, the tray, menus, errors a renderer gets back from IPC) keeps upstream's word
// "Orca" so upstream merges stay clean. APIMes Studio rewrites it where it leaves the process, the
// way the CLI rewrites its output (mes-cli-output-brand.ts) and i18n rewrites translated copy.
import { dialog, ipcMain, Menu, Notification, Tray } from 'electron'
import type { MenuItemConstructorOptions } from 'electron'
import { applyMesBrand } from '../../shared/branding/mes-brand'
import { isMesForkActive } from '../../shared/branding/mes-fork-mode'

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

const MENU_TEXT_FIELDS = ['label', 'sublabel', 'toolTip'] as const

const NOTIFICATION_TEXT_FIELDS = ['title', 'subtitle', 'body'] as const

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object') {
    return false
  }
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function brandFields<T extends Record<string, unknown>>(options: T, fields: readonly string[]): T {
  let copy: Record<string, unknown> | null = null
  for (const field of fields) {
    const value = options[field]
    if (typeof value === 'string') {
      const branded = applyMesBrand(value)
      if (branded !== value) {
        copy ??= { ...options }
        copy[field] = branded
      }
    }
  }
  return (copy ?? options) as T
}

/** Dialog options with their visible copy rebranded; a window or any other argument passes as is. */
export function brandDialogArgument(argument: unknown): unknown {
  if (!isPlainObject(argument)) {
    return argument
  }
  const branded = brandFields(argument, DIALOG_TEXT_FIELDS)
  const buttons = branded.buttons
  if (Array.isArray(buttons) && buttons.some((b) => typeof b === 'string' && /Orca/.test(b))) {
    return {
      ...branded,
      buttons: buttons.map((b) => (typeof b === 'string' ? applyMesBrand(b) : b))
    }
  }
  return branded
}

/** A menu template with every label rebranded, submenus included. */
export function brandMenuTemplate(
  template: readonly MenuItemConstructorOptions[]
): MenuItemConstructorOptions[] {
  return template.map((item) => {
    if (!isPlainObject(item)) {
      return item
    }
    const branded = brandFields(item, MENU_TEXT_FIELDS)
    return Array.isArray(branded.submenu)
      ? { ...branded, submenu: brandMenuTemplate(branded.submenu) }
      : branded
  })
}

/** Rebrands a thrown error's message in place, so the renderer reads APIMes Studio's name. */
export function brandThrownError(error: unknown): unknown {
  if (
    error instanceof Error &&
    typeof error.message === 'string' &&
    /Orca|orca/.test(error.message)
  ) {
    try {
      error.message = applyMesBrand(error.message)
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
      return await listener(...args)
    } catch (error) {
      throw brandThrownError(error)
    }
  }
}

let installed = false

/** Patches Electron's user-facing surfaces once, before any module registers a handler or menu. */
export function installMesMainBrand(): void {
  if (installed || !isMesForkActive()) {
    return
  }
  installed = true

  const dialogs = dialog as unknown as Record<string, (...args: unknown[]) => unknown>
  for (const method of DIALOG_METHODS) {
    const original = dialogs[method]
    if (typeof original === 'function') {
      dialogs[method] = (...args: unknown[]) =>
        original.apply(dialog, args.map(brandDialogArgument))
    }
  }
  const showErrorBox = dialog.showErrorBox
  dialog.showErrorBox = (title: string, content: string) =>
    showErrorBox.call(dialog, applyMesBrand(title), applyMesBrand(content))

  const buildFromTemplate = Menu.buildFromTemplate
  Menu.buildFromTemplate = (template) =>
    buildFromTemplate.call(Menu, brandMenuTemplate(template as MenuItemConstructorOptions[]))

  const setToolTip = Tray.prototype.setToolTip
  Tray.prototype.setToolTip = function (toolTip: string) {
    return setToolTip.call(this, applyMesBrand(toolTip))
  }
  const setTitle = Tray.prototype.setTitle
  Tray.prototype.setTitle = function (title: string, ...rest: unknown[]) {
    return (setTitle as (...a: unknown[]) => void).call(this, applyMesBrand(title), ...rest)
  }

  const show = Notification.prototype.show
  Notification.prototype.show = function () {
    const notification = this as unknown as Record<string, unknown>
    for (const field of NOTIFICATION_TEXT_FIELDS) {
      const value = notification[field]
      if (typeof value === 'string' && /Orca|orca/.test(value)) {
        notification[field] = applyMesBrand(value)
      }
    }
    return show.call(this)
  }

  const handle = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = (channel, listener) => handle(channel, brandedIpcHandler(listener))
  const handleOnce = ipcMain.handleOnce.bind(ipcMain)
  ipcMain.handleOnce = (channel, listener) => handleOnce(channel, brandedIpcHandler(listener))
}
