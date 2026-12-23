import { Notification, powerMonitor, type BrowserWindow } from 'electron'
import { APIMES_PRODUCT_NAME } from '../../../shared/branding/apimes-brand'
import { mainProcessState } from '../../startup/main-process-state'
import { fullAppWindows } from '../app-window-registry'
import { isWindowShownAndVisible } from '../visibility/main-window-visibility'
import { translateMain } from '../../i18n/main-i18n'
import { canHideToSystemTray } from '../../tray/system-tray'
import { cancelPendingTrayClose, requestTrayClose } from './pending-tray-close'
import type { NativeSettingsProjection } from '../../core-desktop/native-settings-projection'
import { isNativeUpdateInstallUnderWay } from '../../updater/updater-service-slot'
import { isSystemSessionEnding } from '../../crash-reporting/process-exits/expected-teardown-state'
import { shouldAskWindowCloseBehavior, isWindowTeardown } from './window-close-decision'
import type { CreateMainWindowOptions } from './main-window-contracts'
import type { MainWindowFocusLifecycle } from './main-window-focus-lifecycle'

export function installWindowClosePreferences({
  mainWindow,
  nativeSettings,
  opts,
  focus
}: {
  mainWindow: BrowserWindow
  nativeSettings: NativeSettingsProjection | null
  opts?: CreateMainWindowOptions
  focus: MainWindowFocusLifecycle
}): { shouldAsk: () => boolean; hideToTrayIfEnabled: () => boolean; dispose: () => void } {
  // A canceled shutdown query must not permanently disable close preferences.
  let shutdownQueryUntil = 0
  const onShutdownQuery = (): void => {
    shutdownQueryUntil = Date.now() + 5000
  }
  if (nativeSettings && process.platform === 'linux') {
    powerMonitor.on('shutdown', onShutdownQuery)
  }
  if (process.platform === 'win32') {
    mainWindow.on('query-session-end', onShutdownQuery)
  }

  const isTearingDown = (): boolean =>
    isWindowTeardown({
      quitting: opts?.getIsQuitting?.() === true,
      installingUpdate: isNativeUpdateInstallUnderWay(),
      sessionEnding: isSystemSessionEnding() || Date.now() < shutdownQueryUntil
    })

  const shouldAsk = (): boolean =>
    !!nativeSettings &&
    shouldAskWindowCloseBehavior(process.platform, nativeSettings.getSettings(), isTearingDown(), {
      isServeMode: mainProcessState.isServeMode,
      hasOpenedMainWindow: mainProcessState.hasOpenedMainWindow,
      mainVisible: isWindowShownAndVisible(mainWindow),
      fullWindows: fullAppWindows()
    })

  const canMinimizeOnClose = (): boolean =>
    !mainWindow.isDestroyed() &&
    !focus.isRendererProcessGone() &&
    !(mainWindow.webContents.isCrashed?.() ?? false) &&
    !isTearingDown() &&
    nativeSettings?.getSettings().minimizeToTrayOnClose === true

  const hideToTrayIfEnabled = (): boolean => {
    if (!['win32', 'linux'].includes(process.platform) || !canMinimizeOnClose()) {
      cancelPendingTrayClose(mainWindow)
      return false
    }
    if (process.platform === 'linux') {
      requestTrayClose({
        window: mainWindow,
        probe: canHideToSystemTray,
        isDestroyed: () => mainWindow.isDestroyed(),
        isEligible: canMinimizeOnClose,
        close: () => mainWindow.close(),
        hide: hideWindowToTray,
        minimize: () => mainWindow.minimize()
      })
      return true
    }
    hideWindowToTray()
    return true
  }

  const hideWindowToTray = (): void => {
    mainWindow.hide()
    // Persist the one-time tray notice so later minimize actions stay quiet.
    if (nativeSettings && nativeSettings.getUI().trayMinimizeNoticeShown !== true) {
      try {
        new Notification({
          title: APIMES_PRODUCT_NAME,
          body: translateMain(
            'tray.minimizeNotice.body',
            'APIMes is still running in the system tray'
          )
        }).show()
      } catch {
        // Notification is best-effort — never block hiding the window.
      }
      void nativeSettings.requestCoreWrite({
        kind: 'ui',
        updates: { trayMinimizeNoticeShown: true }
      })
    }
  }

  const onReactivate = (): void => cancelPendingTrayClose(mainWindow)
  mainWindow.on('restore', onReactivate)
  mainWindow.on('focus', onReactivate)

  return {
    shouldAsk,
    hideToTrayIfEnabled,
    dispose() {
      if (nativeSettings && process.platform === 'linux') {
        powerMonitor.off('shutdown', onShutdownQuery)
      }
      if (process.platform === 'win32') {
        mainWindow.off('query-session-end', onShutdownQuery)
      }
      mainWindow.removeListener('restore', onReactivate)
      mainWindow.removeListener('focus', onReactivate)
    }
  }
}
