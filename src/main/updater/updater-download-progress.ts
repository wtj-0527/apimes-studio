import { createUpdateMeter } from '../../shared/updater/update-download'
import type { UpdaterHandlerContext } from './updater-handler-context'
import * as linuxPackageRecovery from './linux-package/linux-package-update-recovery'

export function registerDownloadProgress({
  autoUpdater,
  clearBackgroundCheckLaunchPending,
  getPendingInstallVersion,
  getCurrentStatus,
  sendStatus
}: Pick<
  UpdaterHandlerContext,
  | 'autoUpdater'
  | 'clearBackgroundCheckLaunchPending'
  | 'getPendingInstallVersion'
  | 'getCurrentStatus'
  | 'sendStatus'
>): void {
  let meter = createUpdateMeter()
  autoUpdater.on('download-progress', (progress) => {
    clearBackgroundCheckLaunchPending()
    const version = getPendingInstallVersion()
    linuxPackageRecovery.clearTrackedLinuxPackageArtifactForOtherVersion(version)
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
    sendStatus({
      state: 'downloading',
      ...meter({
        transferred: progress.transferred,
        total: progress.total,
        bytesPerSecond: progress.bytesPerSecond
      }),
      percent: Math.min(100, Math.max(floor, Math.round(progress.percent))),
      version
    })
  })
}
