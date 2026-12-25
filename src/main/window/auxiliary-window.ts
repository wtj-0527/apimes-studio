import type { BrowserWindow } from 'electron'

export function excludeFromWindowMenu(window: BrowserWindow): void {
  if (process.platform === 'darwin') {
    const exclude = (): void => {
      window.excludedFromShownWindowsMenu = true
    }
    exclude()
    window.on('show', exclude)
  }
}
