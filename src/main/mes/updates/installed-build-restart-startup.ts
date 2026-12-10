// Mes fork layer: wires installed-build-restart.ts into the packaged app (Linux deb/rpm, macOS).
import { statSync } from 'node:fs'
import { app, Notification } from 'electron'
import { hasAutomaticInstallBlockingWork } from '../../updater/lifecycle/automatic-install-blocking-work'
import { isNativeUpdateInstallUnderWay } from '../../updater/updater-service-slot'
import { getLinuxRootPackageType } from '../../updater/linux-package/linux-update-package-type'
import { isProcessQuitRequested, quitProcess } from '../../startup/quit/process-quit-request'
import { announceRuntimeRelaunch, relaunchApp } from '../../startup/quit/app-relaunch'
import {
  createInstalledBuildRestartCheck,
  type InstalledBuildIdentity
} from './installed-build-restart'

const CHECK_INTERVAL_MS = 30_000

function readExecutableIdentity(): InstalledBuildIdentity | null {
  try {
    const stats = statSync(process.execPath)
    return { ino: stats.ino, size: stats.size, mtimeMs: stats.mtimeMs }
  } catch {
    return null
  }
}

/** Only installs a package manager or a drag-and-drop replaces in place; AppImage and Windows differ. */
export function installedBuildRestartApplies(): boolean {
  if (!app.isPackaged) {
    return false
  }
  if (process.platform === 'darwin') {
    return true
  }
  return process.platform === 'linux' && getLinuxRootPackageType() !== null
}

function notifyWaiting(): void {
  if (!Notification.isSupported()) {
    return
  }
  const zh = app.getLocale().toLowerCase().startsWith('zh')
  new Notification({
    title: zh ? 'APIMes Studio 已安装新版本' : 'APIMes Studio was updated',
    body: zh
      ? '正在运行的终端和智能体结束后会自动重启，换用新版本。'
      : 'It restarts on the new version once running terminals and agents finish.'
  }).show()
}

async function restart(): Promise<void> {
  await announceRuntimeRelaunch().catch(() => undefined)
  relaunchApp('installed-build-replaced')
  quitProcess()
}

export function startInstalledBuildRestart(): void {
  if (!installedBuildRestartApplies()) {
    return
  }
  const check = createInstalledBuildRestartCheck({
    readIdentity: readExecutableIdentity,
    hasBlockingWork: hasAutomaticInstallBlockingWork,
    isRestartHandledElsewhere: () => isNativeUpdateInstallUnderWay() || isProcessQuitRequested(),
    notifyWaiting,
    restart: () => void restart()
  })
  const timer = setInterval(() => {
    if (check() === 'restarting') {
      clearInterval(timer)
    }
  }, CHECK_INTERVAL_MS)
  timer.unref()
}
