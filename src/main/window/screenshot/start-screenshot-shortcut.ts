import type { KeybindingOverrides } from '#shared/keybindings/types'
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

/** Turns on the system-wide chord once the first app window is open. */
export function startScreenshotShortcutWithFirstWindow(
  getOverrides: () => KeybindingOverrides | undefined
): void {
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
