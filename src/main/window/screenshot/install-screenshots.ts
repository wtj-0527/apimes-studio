import type { KeybindingOverrides } from '#shared/keybindings/types'
import { SCREENSHOT_IPC_CHANNELS } from '#shared/screenshot/screenshot-contract'
import { registerLazyIpcHandleGroup } from '../../ipc/lazy-ipc-handle-group'
import { hasFullTrustWindow, onAppWindowsChanged } from '../app-window-registry'

let shortcut: { refresh: () => void } | null = null

async function startShortcut(getOverrides: () => KeybindingOverrides | undefined): Promise<void> {
  const [{ installScreenshotShortcut }, { captureFromShortcut }] = await Promise.all([
    import('./screenshot-shortcut'),
    import('./capture-from-shortcut')
  ])
  shortcut = installScreenshotShortcut(getOverrides, () => void captureFromShortcut())
}

/** Re-reads the chord after a keybinding change; does nothing until a window has opened. */
export function refreshScreenshotShortcut(): void {
  shortcut?.refresh()
}

/** Registers the channels now and loads the rest later; the system-wide chord waits for the first app window. */
export function installScreenshots(getOverrides: () => KeybindingOverrides | undefined): void {
  registerLazyIpcHandleGroup(SCREENSHOT_IPC_CHANNELS, async (ipc) => {
    const { registerScreenshotChannels } = await import('./screenshot-ipc')
    registerScreenshotChannels(ipc)
  })
  let started = false
  const start = (): void => {
    if (started || !hasFullTrustWindow()) {
      return
    }
    started = true
    stopWaiting()
    void startShortcut(getOverrides).catch((error: unknown) =>
      console.error('[screenshot] Could not start the system-wide shortcut:', error)
    )
  }
  const stopWaiting = onAppWindowsChanged(start)
  start()
}
