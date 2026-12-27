import { excludeFromWindowMenu } from '../../window/auxiliary-window'
import { app, BrowserWindow, dialog } from 'electron'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { prepareEarlyMainUiLanguage, translateMain } from '../../i18n/main-i18n'
import { onHostShutdown, isHostStoppingOrShuttingDown } from '../../host/host-shutdown-state'
import {
  backupBeforeUpgrade,
  cleanupUpgradeBackup
} from '../../persistence/profile-state/backup/profile-state-backup-worker'
import { isBackgroundLaunch } from '../../window/activation/foreground-activation-policy'

function explain(error: unknown) {
  if (/ENOSPC|EDQUOT|SQLITE_FULL|disk space|disk is full/i.test(String(error))) {
    return translateMain(
      'startupFailure.backupSpace',
      'Not enough disk space to back up your data.'
    )
  }
  if (/SQLITE_(BUSY|LOCKED)|database.*(busy|locked)|EBUSY/i.test(String(error))) {
    return translateMain(
      'startupFailure.backupBusy',
      'The database is busy. Close other services and retry.'
    )
  }
  return translateMain(
    'startupFailure.backupOther',
    'Backup failed. Check the data directory, permissions and symbolic links.'
  )
}

async function attempt(root: string, interactive: boolean) {
  let progress: BrowserWindow | undefined
  const timer = interactive
    ? setTimeout(() => {
        try {
          const title = translateMain('startupFailure.backupProgress', 'Backing up data…')
          // Parentless native dialogs cannot be dismissed programmatically on macOS.
          progress = new BrowserWindow({
            title,
            width: 360,
            height: 120,
            resizable: false,
            focusable: false,
            autoHideMenuBar: true,
            webPreferences: { sandbox: true }
          })
          excludeFromWindowMenu(progress)
          const label = title.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
          const html = `<meta charset="utf-8"><meta name="color-scheme" content="light dark"><center>${label}<br><progress></progress></center>`
          void progress
            .loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
            .catch(() => undefined)
        } catch (error) {
          console.warn('[upgrade] Progress unavailable', error)
        }
      }, 3000)
    : undefined
  try {
    await backupBeforeUpgrade(root, app.getVersion())
  } finally {
    clearTimeout(timer)
    if (progress && !progress.isDestroyed()) {
      progress.destroy()
    }
  }
}

export async function prepareUpgradeBackup(root: string, serve: boolean): Promise<boolean> {
  if (!app.isPackaged) {
    return true
  }
  const interactive = !serve && !isBackgroundLaunch()
  if (interactive) {
    await prepareEarlyMainUiLanguage()
  }
  for (;;) {
    try {
      await attempt(root, interactive)
      return true
    } catch (error) {
      console.warn('[upgrade] Backup failed', error)
      if (!/^0\.0\.4(?:-|$)/.test(app.getVersion())) {
        if (!interactive) {
          return false
        }
        const { response } = await dialog.showMessageBox({
          type: 'warning',
          message: explain(error),
          buttons: [
            translateMain('startupFailure.backupRetry', 'Retry'),
            translateMain('startupFailure.backupExit', 'Quit')
          ],
          defaultId: 0,
          cancelId: 1,
          noLink: true
        })
        if (response === 0) {
          continue
        }
        return false
      }
      if (interactive) {
        const choice = await dialog.showMessageBox({
          type: 'warning',
          message: explain(error),
          detail: translateMain(
            'startupFailure.backupWarning',
            'If you continue without a backup, you cannot restore your data to 0.0.3 after upgrading.'
          ),
          buttons: [
            translateMain('startupFailure.backupRetry', 'Retry'),
            translateMain('startupFailure.backupSkip', 'Continue without backup'),
            translateMain('startupFailure.backupExit', 'Quit')
          ],
          defaultId: 0,
          cancelId: 2,
          noLink: true
        })
        if (choice.response === 0) {
          continue
        }
        if (choice.response !== 1) {
          return false
        }
      }
      await writeFile(join(root, 'upgrade-0.0.4-skipped'), '', {
        flag: 'wx',
        mode: 0o600,
        flush: true
      }).catch((cause: unknown) => {
        console.warn('[upgrade] Could not persist backup decision', cause)
      })
      return true
    }
  }
}

export function scheduleUpgradeCleanup(root: string, usable: () => boolean) {
  const controller = new AbortController()
  let retry = 60_000
  const interval = 12 * 60 * 60_000
  const check = async () => {
    if (controller.signal.aborted) {
      return
    }
    let next = retry
    try {
      const monotonicTime = Math.floor(performance.timeOrigin + performance.now())
      const drift = Date.now() - monotonicTime
      if (Math.abs(drift) > 60_000) {
        console.warn('[upgrade] Clock changed, retaining backup')
      } else if (isHostStoppingOrShuttingDown() || !usable()) {
        console.warn('[upgrade] Cleanup deferred until desktop is ready')
      } else {
        await cleanupUpgradeBackup(root, controller.signal, monotonicTime)
        next = interval
      }
    } catch (error) {
      const reason =
        error instanceof Error && /^Upgrade backup retained at [a-z ]+$/.test(error.message)
          ? error.message
          : 'Cleanup worker failed'
      console.warn('[upgrade]', reason)
    } finally {
      if (!controller.signal.aborted) {
        retry = next === interval ? 60_000 : Math.min(next * 2, 60 * 60_000)
        timer = setTimeout(check, next).unref()
      }
    }
  }
  let timer = setTimeout(check, 60_000).unref()
  onHostShutdown(() => {
    clearTimeout(timer)
    controller.abort()
  })
}
