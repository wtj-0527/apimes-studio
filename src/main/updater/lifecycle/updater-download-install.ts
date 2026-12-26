import { app } from 'electron'
import {
  beginMacUpdateDownload,
  deferMacQuitUntilInstallerReady,
  isMacInstallRequested,
  setMacInstallPreflightInProgress
} from '../mac-install/updater-mac-install'
import { recordUpdaterLifecycle } from '../updater-lifecycle-diagnostics'
import { newDownloadCancel, type DownloadCancel } from './updater-download-cancel'
import { prestageBunAotRuntimeForUpdate } from '../../runtime/bun-aot-runtime-lifecycle'
import { isExternallyManagedLinuxInstall } from '../linux-package/linux-update-package-type'
import type {
  QuitAndInstallAdmission,
  UpdateStatus
} from '../../../shared/updater/update-status-types'
import { updaterCodedMessage } from '../../../shared/updater/updater-failure-copy'
import { errorMessage } from '../../../shared/errors/error-message'
import {
  AUTO_UPDATE_RETRY_INTERVAL_MS,
  MAC_DEFERRED_STAGING_TIMEOUT_MS,
  QUIT_AND_INSTALL_DELAY_MS
} from './updater-state'
import { UpdaterInstallAdmission } from './updater-install-admission'
import { prepareElectronUpdaterProxySession } from './electron-updater-proxy-session'
import { prepareThisProcessShipItStaging } from '../mac-install/shipit-leftover-recovery'
import type { UpdateInstallTrigger } from './updater-state'
import { isPrunedReleaseDownload } from '../apimes-pruned-release-download'

export abstract class UpdaterDownloadInstall extends UpdaterInstallAdmission {
  private macStagingTimer: ReturnType<typeof setTimeout> | null = null
  // APIMes: the in-flight download's cancel token, the 'available' status it started from, and
  // whether a cancel should start the download again (Retry).
  protected downloadCancel: DownloadCancel | null = null
  // APIMes Studio: the version whose removed files already triggered one fresh check.
  private prunedDownloadRecheckVersion: string | null = null

  protected quitAndInstall(
    trigger: UpdateInstallTrigger,
    isCurrentTeamRestart?: () => boolean
  ): QuitAndInstallAdmission {
    if (this.isBuildSelectionInProgress()) {
      return { accepted: false, reason: 'busy' }
    }
    // The earlier admitted install owns the restart; refusing would abort its renderer preparation.
    if (this.isInstallAlreadyAdmitted()) {
      return { accepted: true, deferred: true }
    }
    // A background check can turn a downloaded offer back into `available` or clear it entirely.
    if (trigger === 'manual' && !this.isManualInstallOfferReady()) {
      return { accepted: false, reason: 'version-mismatch' }
    }

    const version = this.getPendingInstallVersion()
    if (this.holdUpdateForTeamPolicy(version)) {
      this.sendToMainWindow('updater:quitAndInstallAborted')
      return { accepted: false, reason: 'team-policy' }
    }
    if (this.deferHeadlessServeInstall('install', version)) {
      return { accepted: false, reason: 'unsupported-install' }
    }
    // A queued check must not repoint the feed while native staging or installation is pending.
    this.checkAttempts.finish()
    this.clearBackgroundCheckLaunchPending()
    if (
      !this.isMacStagingDeferredToInstall() &&
      deferMacQuitUntilInstallerReady(
        this.currentStatus,
        this.hasInstallableDownloadedVersion(),
        () => this.getPendingInstallVersion(),
        (status) => this.sendStatus(status)
      )
    ) {
      return { accepted: true, deferred: true }
    }

    if (process.platform === 'darwin') {
      setMacInstallPreflightInProgress(true)
    }
    // Defer quit one tick so the renderer can flush state before windows close.
    this.pendingQuitAndInstallTimer = setTimeout(() => {
      void this.performRecordedInstall(trigger, isCurrentTeamRestart)
    }, QUIT_AND_INSTALL_DELAY_MS)
    return { accepted: true }
  }

  protected publishUpdateOffer(
    status: UpdateStatus,
    { eligible, backgroundCheck }: { eligible: boolean; backgroundCheck: boolean }
  ): void {
    if (status.state === 'available' && this.holdUpdateForTeamPolicy(status.version)) {
      return
    }
    const required = status.state === 'available' && this.isRequiredTeamUpdate(status.version)
    if (status.state === 'available' && this.autoUpdater && this.implicitInstallOnQuit) {
      this.macTeamDownloadDeferred = this.shouldDeferTeamMacStaging()
      this.autoUpdater.autoInstallOnAppQuit = !required && !this.macTeamDownloadDeferred
    }
    this.automaticDownloadOfferVersion =
      eligible && backgroundCheck && status.state === 'available' && !status.externallyManaged
        ? status.version
        : null
    const autoDownload =
      backgroundCheck &&
      this.pendingUserInitiatedCheckAfterInFlight === null &&
      status.state === 'available' &&
      this.canDownloadAutomatically(status.version)
    this.sendStatus(
      required
        ? { ...status, ...this.requiredUpdateStatusFields() }
        : autoDownload
          ? { ...status, automaticDownload: true }
          : status
    )
    if (required && status.state === 'available' && !status.externallyManaged) {
      this.downloadUpdate()
    } else if (autoDownload) {
      this.downloadAvailableUpdateAutomatically()
    }
  }

  protected watchMacStaging(version: string): void {
    if (this.macInstallerStagingVersion !== null) {
      return
    }
    this.macInstallerStagingVersion = version
    this.macStagingTimer = setTimeout(() => {
      this.macStagingTimer = null
      if (this.currentStatus.state === 'downloading' && this.currentStatus.version === version) {
        // Squirrel may still finish this attempt. Keep its version fenced until a native result.
        this.sendStatus({
          state: 'error',
          failurePhase: 'download',
          version,
          retryable: false,
          ...updaterCodedMessage('macStagingTimeout')
        })
      }
    }, MAC_DEFERRED_STAGING_TIMEOUT_MS)
  }

  protected finishMacStaging(): string | null {
    const version = this.macInstallerStagingVersion
    this.macInstallerStagingVersion = null
    if (this.macStagingTimer) {
      clearTimeout(this.macStagingTimer)
      this.macStagingTimer = null
    }
    return version
  }

  protected downloadAvailableUpdateAutomatically(): void {
    if (
      !this.backgroundCheckLaunchPending &&
      this.currentStatus.state === 'available' &&
      this.canDownloadAutomatically(this.currentStatus.version)
    ) {
      this.downloadUpdate(true)
    }
  }

  private canDownloadAutomatically(version: string): boolean {
    return (
      app.isPackaged &&
      this.isAutomaticDownloadAndInstallEnabled() &&
      this.implicitInstallOnQuit &&
      this.automaticDownloadOfferVersion === version &&
      this.activeUpdateSource === 'release' &&
      !this.isPinnedBuildActive
    )
  }

  protected downloadUpdate(automatic = false): void {
    if (
      this.localBuildSelectionInProgress ||
      this.pinnedBuildSelectionInProgress ||
      this.pendingQuitAndInstallTimer ||
      this.quitAndInstallInProgress ||
      isMacInstallRequested() ||
      this.macInstallerStagingVersion !== null ||
      this.downloadInFlight
    ) {
      return
    }
    // Retain availableVersion after errors so Retry Download still works.
    if (this.currentStatus.state === 'available' && this.currentStatus.externallyManaged) {
      return
    }
    const canStart =
      this.currentStatus.state === 'available' ||
      (this.currentStatus.state === 'error' && this.hasInstallableDownloadedVersion())
    if (!canStart) {
      return
    }
    const version =
      this.currentStatus.state === 'available' ? this.currentStatus.version : this.availableVersion
    if (!version || this.holdUpdateForTeamPolicy(version)) {
      return
    }
    // Enforce host installability in main for older renderers and direct IPC callers.
    if (isExternallyManagedLinuxInstall()) {
      recordUpdaterLifecycle('linux_package_externally_managed_download_blocked', {
        version
      })
      // A refused Linux pin still owns the release feed; unwind it or background checks remain disabled.
      this.clearAvailableUpdateContext()
      this.restoreReleaseUpdateSource()
      this.sendStatus({
        state: 'error',
        ...updaterCodedMessage('linuxPackageExternallyManaged'),
        version,
        retryable: false
      })
      return
    }
    if (this.deferHeadlessServeInstall('download', version)) {
      return
    }
    const from: UpdateStatus =
      this.currentStatus.state === 'available'
        ? this.currentStatus
        : { state: 'available', version, changelog: null }
    this.finishMacStaging()
    this.automaticDownloadVersion = automatic ? version : null
    this.downloadInFlight = true
    const localBuildDownload = this.activeUpdateSource === 'local'
    beginMacUpdateDownload()
    // Acknowledge acceptance before setup delays progress events so the card responds immediately.
    const required = this.isRequiredTeamUpdate(version)
    this.sendStatus({
      state: 'downloading',
      percent: this.autoUpdater?.resumePercent?.(version) ?? 0,
      version,
      ...(required ? this.requiredUpdateStatusFields() : {})
    })
    const cancel = newDownloadCancel(from)
    this.downloadCancel = cancel
    const startDownload = async (): Promise<void> => {
      if (cancel?.token.cancelled) {
        this.downloadCancel = null
        this.finishCancelledDownload(cancel)
        return
      }
      if (this.holdUpdateForTeamPolicy(version)) {
        this.downloadInFlight = false
        return
      }
      void prestageBunAotRuntimeForUpdate(version)
      try {
        prepareElectronUpdaterProxySession()
        await this.getAutoUpdater()
          .downloadUpdate(cancel?.token)
          .then(() => {
            if (this.downloadCancel === cancel) {
              this.downloadCancel = null
            }
          })
      } catch (err) {
        this.downloadInFlight = false
        if (this.downloadCancel === cancel) {
          this.downloadCancel = null
        }
        if (cancel?.token.cancelled) {
          this.finishCancelledDownload(cancel)
          return
        }
        const message = errorMessage(err)
        if (localBuildDownload) {
          this.sendLocalBuildErrorAndRestore(message)
        } else {
          this.sendErrorStatus(message)
          if (isPrunedReleaseDownload(message) && this.prunedDownloadRecheckVersion !== version) {
            // Ask the feed again once instead of offering a retry of a removed release.
            this.prunedDownloadRecheckVersion = version
            this.clearAvailableUpdateContext()
            this.checkForUpdatesFromMenu()
          } else if (this.isRequiredTeamUpdate(version)) {
            this.scheduleAutomaticUpdateCheck(AUTO_UPDATE_RETRY_INTERVAL_MS)
          }
        }
      }
    }
    // Prepare before download because Squirrel stages on completion unless staging is deferred to install.
    const preparingStaging = this.isMacStagingDeferredToInstall()
      ? null
      : prepareThisProcessShipItStaging()
    if (preparingStaging) {
      void preparingStaging.then(startDownload)
    } else {
      void startDownload()
    }
  }

  /** APIMes: stops the update download; retry resumes a stalled full download. */
  cancelDownload(retry = false): void {
    if (this.currentStatus.state === 'downloading' && !retry && !isMacInstallRequested()) {
      this.consent.cancel()
    }
    const cancel = this.downloadCancel
    if (!cancel || cancel.token.cancelled || this.currentStatus.state !== 'downloading') {
      return
    }
    cancel.retry = retry
    recordUpdaterLifecycle('download_cancelled', { version: this.currentStatus.version, retry })
    cancel.token.cancel()
  }

  // The card goes back to offering the update; Retry downloads it again straight away.
  private finishCancelledDownload(cancel: DownloadCancel): void {
    this.automaticDownloadVersion = null
    if (!cancel.retry) {
      this.sendStatus(cancel.from, { force: true })
    } else {
      this.currentStatus = cancel.from
      this.downloadUpdate()
    }
  }

  protected isQuittingForUpdate(): boolean {
    return this.quittingForUpdate
  }

  /** True once the native updater is closing windows to install; false during preflight, cleanup or deferred staging. */
  isNativeUpdateInstallUnderWay(): boolean {
    return this.quitAndInstallNativeInvoked && !this.isAwaitingMacStaging()
  }
}
