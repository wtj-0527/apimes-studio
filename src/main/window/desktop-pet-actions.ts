import { safelyRevealWindow } from './activation/focus-existing-window'
import { type BrowserWindow, Menu } from 'electron'
import type { PetState, PetCommand } from '../../shared/pets/desktop-pet'
import { mainWindow, focusedFullWindow } from './app-window-registry'
import {
  openNotificationClickRoute,
  resolveChatNoticeClickRoute,
  resolveNotificationClickRoute
} from '../ipc/notifications/notification-click-route'

function revealApp(): void {
  const win = mainWindow() ?? focusedFullWindow()?.window
  if (win) {
    safelyRevealWindow(win)
  }
}

export function openPetTarget(state: PetState): void {
  const target = state.target
  const route =
    target &&
    (resolveChatNoticeClickRoute(target.worktreeId, target.paneKey) ??
      resolveNotificationClickRoute(target.worktreeId, target.paneKey, false))
  if (route) {
    void openNotificationClickRoute(route).catch(console.error)
  } else {
    revealApp()
  }
}
export function showPetMenu(
  pet: BrowserWindow,
  state: PetState,
  command: (action: PetCommand) => void
): void {
  Menu.buildFromTemplate([
    {
      label: state.labels.chat,
      type: 'checkbox',
      checked: !!state.chat,
      click: (item) => command({ chatEnabled: item.checked })
    },
    { label: state.labels.back, click: () => command('back') },
    { label: state.labels.hide, click: () => command('hide') },
    {
      label: state.labels.size,
      submenu: [60, 120, 180, 240, 300, 360].map((size) => ({
        label: String(size),
        click: () => command({ size })
      }))
    },
    {
      label: state.labels.choose,
      submenu: [
        ...state.models.map((label, model) => ({ label, click: () => command({ model }) })),
        { type: 'separator' },
        { label: state.labels.upload, click: () => command('upload') },
        { label: state.labels.bundle, click: () => command('bundle') }
      ]
    },
    { type: 'separator' },
    {
      label: state.labels.settings,
      click: () => {
        revealApp()
        command('settings')
      }
    }
  ]).popup({ window: pet })
}
