import type { CancellationToken, autoUpdater as electronUpdaterAutoUpdater } from 'electron-updater'

export type ElectronAutoUpdater = typeof electronUpdaterAutoUpdater & {
  resumePercent?(version: string): number
}

export function loadElectronAutoUpdater(): ElectronAutoUpdater {
  // Loading validates app.getVersion(); defer until packaged-update guards pass.
  return (require('electron-updater') as { autoUpdater: ElectronAutoUpdater }).autoUpdater
}

/** APIMes: a token that cancels an in-flight update download (loaded lazily like the updater). */
export function createUpdateCancellationToken(): CancellationToken {
  const updater: { CancellationToken: new () => CancellationToken } = require('electron-updater')
  return new updater.CancellationToken()
}
