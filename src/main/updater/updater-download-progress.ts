import { createUpdateMeter } from '../../shared/updater/update-download'
import type { UpdaterHandlerContext } from './updater-handler-context'
import * as linuxPackageRecovery from './linux-package/linux-package-update-recovery'

export function registerDownloadProgress({
  autoUpdater,
  clearBackgroundCheckLaunchPending,
  getPendingInstallVersion,
  getCurrentStatus,
  hasActiveDownloadAttempt,
  publishDownloadProgress
}: Pick<
  UpdaterHandlerContext,
  | 'autoUpdater'
  | 'clearBackgroundCheckLaunchPending'
  | 'getPendingInstallVersion'
  | 'getCurrentStatus'
  | 'hasActiveDownloadAttempt'
  | 'publishDownloadProgress'
>): void {
  let meter = createUpdateMeter()
  autoUpdater.on('download-progress', (progress) => {
    if (!hasActiveDownloadAttempt()) {
      return
    }
    clearBackgroundCheckLaunchPending()
    const version = getPendingInstallVersion()
    linuxPackageRecovery.clearTrackedLinuxPackageArtifactForOtherVersion(version)
    if (typeof progress.delta === 'number' && !(progress.delta > 0) && progress.transferred !== 0) {
      return
    }
    const current = getCurrentStatus()
    if (
      current.state !== 'downloading' ||
      current.version !== version ||
      current.transferred == null
    ) {
      meter = createUpdateMeter()
    }
    // Falling back to the full file restarts the byte meter for the same update.
    const floor =
      current.state === 'downloading' && current.version === version ? current.percent : 0
    publishDownloadProgress(
      version,
      Math.min(100, Math.max(floor, Math.round(progress.percent))),
      progress.transferred,
      meter({
        transferred: progress.transferred,
        total: progress.total,
        bytesPerSecond: progress.bytesPerSecond
      })
    )
  })
}
