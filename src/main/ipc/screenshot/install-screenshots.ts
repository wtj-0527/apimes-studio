import type { KeybindingOverrides } from '#shared/keybindings/types'
import { SCREENSHOT_IPC_CHANNELS } from '#shared/screenshot/screenshot-contract'
import { startScreenshotShortcutWithFirstWindow } from '../../window/screenshot/start-screenshot-shortcut'
import { registerLazyIpcHandleGroup } from '../lazy-ipc-handle-group'

/** Registers the channels now and loads their code on first use. */
export function installScreenshots(getOverrides: () => KeybindingOverrides | undefined): void {
  registerLazyIpcHandleGroup(SCREENSHOT_IPC_CHANNELS, async (ipc) => {
    const { registerScreenshotChannels } = await import('./screenshot-ipc')
    registerScreenshotChannels(ipc)
  })
  startScreenshotShortcutWithFirstWindow(getOverrides)
}
