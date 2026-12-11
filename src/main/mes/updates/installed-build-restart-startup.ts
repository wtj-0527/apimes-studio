// Mes fork layer: wires installed-build-restart.ts into the packaged app (Linux deb/rpm, macOS).
// A package manager or Finder replacing the app changes the executable's folder, so a folder
// watch starts the checks; nothing runs while the install is untouched.
import { watch, type FSWatcher } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { app, Notification } from 'electron'
import { hasAutomaticInstallBlockingWork } from '../../updater/lifecycle/automatic-install-blocking-work'
import { isNativeUpdateInstallUnderWay } from '../../updater/updater-service-slot'
import { isProcessQuitRequested, quitProcess } from '../../startup/quit/process-quit-request'
import { announceRuntimeRelaunch, relaunchApp } from '../../startup/quit/app-relaunch'
import {
  createInstalledBuildRestartCheck,
  nextCheckDelayMs,
  type InstalledBuildCheckResult,
  type InstalledBuildIdentity
} from './installed-build-restart'

const SETTLE_DELAY_MS = 5_000

async function readExecutableIdentity(): Promise<InstalledBuildIdentity | null> {
  try {
    const stats = await stat(process.execPath)
    return { ino: stats.ino, size: stats.size, mtimeMs: stats.mtimeMs }
  } catch {
    return null
  }
}

/** Only a package manager or a drag-and-drop replaces the app in place; AppImage and Windows differ. */
async function installedBuildRestartApplies(): Promise<boolean> {
  if (!app.isPackaged) {
    return false
  }
  if (process.platform === 'darwin') {
    return true
  }
  if (process.platform !== 'linux') {
    return false
  }
  // The deb/rpm packages carry this marker (see linux-update-package-type.ts).
  const marker = await readFile(join(process.resourcesPath, 'package-type'), 'utf8').catch(() => '')
  return marker.trim() === 'deb' || marker.trim() === 'rpm'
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

export async function startInstalledBuildRestart(): Promise<void> {
  if (!(await installedBuildRestartApplies())) {
    return
  }
  const check = await createInstalledBuildRestartCheck({
    readIdentity: readExecutableIdentity,
    hasBlockingWork: hasAutomaticInstallBlockingWork,
    isRestartHandledElsewhere: () => isNativeUpdateInstallUnderWay() || isProcessQuitRequested(),
    notifyWaiting,
    restart: () => void restart()
  })
  let watcher: FSWatcher | null = null
  let pending: NodeJS.Timeout | null = null
  let attempt = 0
  let last: InstalledBuildCheckResult = 'idle'

  const schedule = (delayMs: number): void => {
    if (pending) {
      clearTimeout(pending)
    }
    pending = setTimeout(() => {
      pending = null
      void check().then((result) => {
        attempt = result === last ? attempt + 1 : 0
        last = result
        if (result === 'restarting') {
          watcher?.close()
          return
        }
        const delay = nextCheckDelayMs(result, attempt)
        if (delay !== null) {
          schedule(delay)
        }
      })
    }, delayMs)
    pending.unref()
  }

  try {
    watcher = watch(dirname(process.execPath), { persistent: false }, () => {
      attempt = 0
      schedule(SETTLE_DELAY_MS)
    })
    watcher.on('error', () => watcher?.close())
  } catch (error) {
    console.warn('[mes] Could not watch the installed app folder:', error)
  }
}
