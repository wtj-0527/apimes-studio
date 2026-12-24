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
    sendStatus({
      state: 'downloading',
      ...meter({
        transferred: progress.transferred,
        total: progress.total,
        bytesPerSecond: progress.bytesPerSecond
      }),
      percent: Math.round(progress.percent),
      version
    })
  })
}
