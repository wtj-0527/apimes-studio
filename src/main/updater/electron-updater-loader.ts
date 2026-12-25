import type { CancellationToken, autoUpdater as electronUpdaterAutoUpdater } from 'electron-updater'
import { createUpdaterRangeSession } from './lifecycle/electron-updater-proxy-session'

export type ElectronAutoUpdater = typeof electronUpdaterAutoUpdater & {
  httpExecutor?: { createRangeSession?: typeof createUpdaterRangeSession }
  resumePercent?(version: string): number
}

export function loadElectronAutoUpdater(): ElectronAutoUpdater {
  // Loading validates app.getVersion(); defer until packaged-update guards pass.
  const updater = (require('electron-updater') as { autoUpdater: ElectronAutoUpdater }).autoUpdater
  if (updater.httpExecutor) {
    updater.httpExecutor.createRangeSession = createUpdaterRangeSession
  }
  return updater
}

/** APIMes: a token that cancels an in-flight update download (loaded lazily like the updater). */
export function createUpdateCancellationToken(): CancellationToken {
  const updater: { CancellationToken: new () => CancellationToken } = require('electron-updater')
  return new updater.CancellationToken()
}
