import { app } from 'electron'
import { prestageBunAotRuntimeForUpdate } from '../../bun-runtime/bun-aot-runtime-lifecycle'
import { errorMessage } from '../../../shared/errors/error-message'
import type { UpdateStatus } from '../../../shared/updater/update-status-types'
import { updaterCodedMessage } from '../../../shared/updater/updater-failure-copy'
import type { UpdateCheckRun } from '../checks/update-check-run'
import type { UpdateCheckSchedule } from '../checks/update-check-schedule'
import type { InstallHandoff } from '../install/install-handoff'
import type { InstallPreparation } from '../install/install-preparation'
import type { InstallRequests } from '../install/install-requests'
import type { MacStagingWatch } from '../install/mac-staging-watch'
import type { QuitTimeInstall } from '../install/quit-time-install'
import type { RequiredTeamRestart } from '../install/required-team-restart'
import { isExternallyManagedLinuxInstall } from '../linux-package/linux-update-package-type'
import { prepareThisProcessShipItStaging } from '../mac-install/shipit-leftover-recovery'
import { beginMacUpdateDownload, isMacInstallRequested } from '../mac-install/updater-mac-install'
import { isPrunedReleaseDownload } from '../apimes-pruned-release-download'
import type { UpdateFeed } from '../releases/update-feed'
import { recordUpdaterLifecycle } from '../updater-lifecycle-diagnostics'
import type { AvailableUpdate } from './available-update'
import type { UpdateConsent } from './update-consent'
import { newDownloadCancel, type DownloadCancel } from './updater-download-cancel'
import { prepareElectronUpdaterProxySession } from './electron-updater-proxy-session'
import type { TeamUpdateRules } from './team-update-rules'
import type { UpdateStatusPublisher } from './update-status-publisher'
import type { UpdaterSettings } from './updater-settings'
import { AUTO_UPDATE_RETRY_INTERVAL_MS } from './updater-state'

/** Offers a found update, downloads it, and passes a finished download on to be installed. */
export class UpdateDownloads {
  // APIMes: the running download's cancel token, the offer it started from, and whether to retry.
  private downloadCancel: DownloadCancel | null = null
  // APIMes: the version whose removed files already triggered one fresh check.
  private prunedDownloadRecheckVersion: string | null = null

  constructor(
    private readonly updater: {
      settings: Pick<UpdaterSettings, 'isAutomaticDownloadAndInstallEnabled'>
      feed: UpdateFeed
      available: AvailableUpdate
      check: Pick<UpdateCheckRun, 'launchPending' | 'queuedUserCheck'>
      status: UpdateStatusPublisher
      schedule: Pick<UpdateCheckSchedule, 'scheduleIn'>
      teamRules: TeamUpdateRules
      quitTimeInstall: QuitTimeInstall
      requiredRestart: Pick<RequiredTeamRestart, 'publishDownload'>
      macStaging: Pick<MacStagingWatch, 'finish' | 'version'>
      handoff: Pick<InstallHandoff, 'isAdmitted' | 'isRequested'>
      preparation: Pick<InstallPreparation, 'deferUnsupervisedServe'>
      installs: Pick<InstallRequests, 'request'>
      consent: UpdateConsent
      checkFromMenu: () => void
    }
  ) {}

  publishOffer(
    offer: UpdateStatus,
    { eligible, backgroundCheck }: { eligible: boolean; backgroundCheck: boolean }
  ): void {
    const { available, check, status, teamRules, quitTimeInstall } = this.updater
    if (offer.state === 'available' && teamRules.hold(offer.version)) {
      return
    }
    const required = offer.state === 'available' && teamRules.requires(offer.version)
    if (offer.state === 'available') {
      quitTimeInstall.applyToOffer(required)
    }
    available.setAutomaticOffer(
      eligible && backgroundCheck && offer.state === 'available' && !offer.externallyManaged
        ? offer.version
        : null
    )
    const autoDownload =
      backgroundCheck &&
      check.queuedUserCheck === null &&
      offer.state === 'available' &&
      this.canDownloadAutomatically(offer.version)
    status.send(
      required
        ? { ...offer, ...teamRules.requiredStatusFields() }
        : autoDownload
          ? { ...offer, automaticDownload: true }
          : offer
    )
    if (required && offer.state === 'available' && !offer.externallyManaged) {
      this.download()
    } else if (autoDownload) {
      this.downloadOfferAutomatically()
    }
  }

  publishProgress(download: UpdateStatus): void {
    const {
      settings,
      available,
      status,
      teamRules,
      requiredRestart,
      macStaging,
      handoff,
      installs,
      consent
    } = this.updater
    if (download.state === 'downloading' && teamRules.requires(download.version)) {
      status.send({ ...download, ...teamRules.requiredStatusFields() })
      return
    }
    if (download.state === 'downloaded') {
      macStaging.finish()
      if (teamRules.hold(download.version)) {
        return
      }
      if (consent.pending()) {
        if (handoff.isAdmitted) {
          return
        }
        if (consent.permits(download.version)) {
          status.send({ ...download, installing: true }, { force: true })
          installs.request('card')
          return
        }
        consent.cancel()
        download = { ...download, automaticInstallHeld: true }
      }
      if (teamRules.requires(download.version)) {
        requiredRestart.publishDownload(download)
        return
      }
    }
    if (download.state !== 'downloaded' || !available.isAutomaticDownload(download.version)) {
      status.send(download)
      return
    }
    if (handoff.isRequested) {
      return
    }
    const automatic = settings.isAutomaticDownloadAndInstallEnabled()
    status.send(automatic ? { ...download, installing: true } : download, { force: true })
    if (automatic) {
      installs.request('automatic')
    }
  }

  downloadOfferAutomatically(): void {
    const { check, status } = this.updater
    if (
      !check.launchPending &&
      status.current.state === 'available' &&
      this.canDownloadAutomatically(status.current.version)
    ) {
      this.download(true)
    }
  }

  private canDownloadAutomatically(version: string): boolean {
    const { settings, feed, available, quitTimeInstall } = this.updater
    return (
      app.isPackaged &&
      settings.isAutomaticDownloadAndInstallEnabled() &&
      quitTimeInstall.isSupported &&
      available.isAutomaticOffer(version) &&
      feed.isRoutine
    )
  }

  download(automatic = false): void {
    const {
      feed,
      available,
      status,
      schedule,
      teamRules,
      quitTimeInstall,
      macStaging,
      handoff,
      preparation
    } = this.updater
    if (
      feed.isSelectingBuild ||
      handoff.isAdmitted ||
      macStaging.version !== null ||
      available.isDownloadInFlight
    ) {
      return
    }
    // Retain the available version after errors so Retry Download still works.
    if (status.current.state === 'available' && status.current.externallyManaged) {
      return
    }
    const canStart =
      status.current.state === 'available' ||
      (status.current.state === 'error' && available.isInstallable())
    if (!canStart) {
      return
    }
    const version =
      status.current.state === 'available' ? status.current.version : available.version
    if (!version || teamRules.hold(version)) {
      return
    }
    // Enforce host installability in main for older renderers and direct IPC callers.
    if (isExternallyManagedLinuxInstall()) {
      recordUpdaterLifecycle('linux_package_externally_managed_download_blocked', {
        version
      })
      // A refused Linux pin still owns the release feed; unwind it or background checks remain disabled.
      available.clear()
      feed.restoreRelease()
      status.send({
        state: 'error',
        ...updaterCodedMessage('linuxPackageExternallyManaged'),
        version,
        retryable: false
      })
      return
    }
    if (preparation.deferUnsupervisedServe('download', version)) {
      return
    }
    const from: UpdateStatus =
      status.current.state === 'available'
        ? status.current
        : { state: 'available', version, changelog: null }
    macStaging.finish()
    available.beginDownload(version, automatic)
    const localBuildDownload = feed.source === 'local'
    beginMacUpdateDownload()
    // Acknowledge acceptance before setup delays progress events so the card responds immediately.
    const required = teamRules.requires(version)
    status.send({
      state: 'downloading',
      percent: feed.loadedUpdater?.resumePercent?.(version) ?? 0,
      version,
      ...(required ? teamRules.requiredStatusFields() : {})
    })
    const cancel = newDownloadCancel(from)
    this.downloadCancel = cancel
    const startDownload = async (): Promise<void> => {
      if (cancel?.token.cancelled) {
        this.downloadCancel = null
        this.finishCancelledDownload(cancel)
        return
      }
      if (teamRules.hold(version)) {
        available.endDownload()
        return
      }
      void prestageBunAotRuntimeForUpdate(version)
      try {
        prepareElectronUpdaterProxySession()
        await feed
          .autoUpdater()
          .downloadUpdate(cancel?.token)
          .then(() => {
            if (this.downloadCancel === cancel) {
              this.downloadCancel = null
            }
          })
      } catch (err) {
        available.endDownload()
        if (this.downloadCancel === cancel) {
          this.downloadCancel = null
        }
        if (cancel?.token.cancelled) {
          this.finishCancelledDownload(cancel)
          return
        }
        const message = errorMessage(err)
        if (localBuildDownload) {
          status.sendLocalBuildError(message)
        } else {
          status.sendError(message)
          if (isPrunedReleaseDownload(message) && this.prunedDownloadRecheckVersion !== version) {
            // Ask the feed again once instead of offering a retry of a removed release.
            this.prunedDownloadRecheckVersion = version
            available.clear()
            this.updater.checkFromMenu()
          } else if (teamRules.requires(version)) {
            schedule.scheduleIn(AUTO_UPDATE_RETRY_INTERVAL_MS)
          }
        }
      }
    }
    // Prepare before download because Squirrel stages on completion unless staging is deferred to install.
    const preparingStaging = quitTimeInstall.isMacStagingDeferred()
      ? null
      : prepareThisProcessShipItStaging()
    if (preparingStaging) {
      void preparingStaging.then(startDownload)
    } else {
      void startDownload()
    }
  }

  get canCancel(): boolean {
    return this.downloadCancel !== null && !this.downloadCancel.token.cancelled
  }

  /** APIMes: stops the update download; retry resumes a stalled full download. */
  cancel(retry = false): void {
    const { status, consent } = this.updater
    if (status.current.state === 'downloading' && !retry && !isMacInstallRequested()) {
      consent.cancel()
    }
    const cancel = this.downloadCancel
    if (!cancel || cancel.token.cancelled || status.current.state !== 'downloading') {
      return
    }
    cancel.retry = retry
    recordUpdaterLifecycle('download_cancelled', { version: status.current.version, retry })
    cancel.token.cancel()
  }

  // The card goes back to offering the update; Retry downloads it again straight away.
  private finishCancelledDownload(cancel: DownloadCancel): void {
    const { available, status } = this.updater
    available.endDownload()
    available.forgetAutomaticDownload()
    if (!cancel.retry) {
      status.send(cancel.from, { force: true })
    } else {
      status.rewind(cancel.from)
      this.download()
    }
  }
}
