import type { CancellationToken, autoUpdater as electronUpdaterAutoUpdater } from 'electron-updater'

export type ElectronAutoUpdater = typeof electronUpdaterAutoUpdater

export function loadElectronAutoUpdater(): ElectronAutoUpdater {
  // Loading validates app.getVersion(); defer until packaged-update guards pass.
  return (require('electron-updater') as { autoUpdater: ElectronAutoUpdater }).autoUpdater
}

/** Mes: a token that cancels an in-flight update download (loaded lazily like the updater). */
export function createUpdateCancellationToken(): CancellationToken {
  const { CancellationToken: Token } = require('electron-updater') as {
    CancellationToken: new () => CancellationToken
  }
  return new Token()
}
