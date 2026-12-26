import { app } from 'electron'
import { requiredMinimumVersion } from '../releases/updater-release-policy'
import {
  cardRestarts,
  updateCardActions,
  type CardRequest,
  type UpdateCardSnapshot
} from '../../../shared/updater/update-card'
import { UpdateConsent, type RestartTargets } from './update-consent'
import { isMacInstallRequested } from '../mac-install/updater-mac-install'
import type { RemoteServerUpdaterSnapshot } from '../../../shared/remote-runtime/host-catalog/remote-server-update'
import type { UpdateCheckOptions, UpdateStatus } from '../../../shared/updater/update-status-types'
import { UpdaterDownloadInstall } from './updater-download-install'

export abstract class UpdaterCard extends UpdaterDownloadInstall {
  setRestartReader(read: () => RestartTargets | null): void {
    this.consent = new UpdateConsent(read)
  }
  getCard(): UpdateCardSnapshot {
    const status = this.currentStatus
    const version = 'version' in status ? status.version : undefined
    const policy = this.getTeamUpdatePolicy?.()
    const restartVersion = this.consent.pending() ? version : undefined
    const blocked =
      status.state === 'downloading'
        ? !this.downloadCancel || this.downloadCancel.token.cancelled
        : !!restartVersion
    const actions = blocked ? [] : updateCardActions(status, policy?.updateDelayDays === undefined)
    const key = JSON.stringify([
      status.state,
      version,
      status.source,
      status.state === 'error' ? [status.failurePhase, status.retryAction] : null,
      status.state === 'not-available' ? status.delayedUpdate : null,
      actions
    ])
    return {
      // A new terminal must not invalidate Cancel while the download is running.
      ...this.consent.describe(
        key,
        actions.some((action) => cardRestarts(status, action))
      ),
      ...(restartVersion ? { restartVersion } : {}),
      actions,
      mode: this.getEffectiveAutomaticUpdateMode(),
      preferences: {
        mode: this.isTeamUpdatesDisabled()
          ? 'disabled'
          : policy?.forceUpdates
            ? 'forced'
            : requiredMinimumVersion(policy, app.getVersion()) !== undefined
              ? 'minimum'
              : 'editable',
        delayLocked: policy?.updateDelayDays !== undefined
      },
      delayDays: policy?.updateDelayDays ?? this.getUpdateDelayDays?.() ?? 0,
      dismissed:
        status.state === 'available' && !!version && this.getDismissedVersion?.() === version
    }
  }
  async runCard(runtimeId: string, request: CardRequest): Promise<RemoteServerUpdaterSnapshot> {
    const { action, revision } = request
    const status = this.currentStatus
    const remote = runtimeId !== ''
    if (this.updateInstallMode !== 'interactive') {
      throw new Error('remote_update_manual_required')
    }
    if (remote) {
      this.assertRemoteServerUpdateAvailable()
    }
    const card = this.getCard()
    if (
      request.runtimeId !== runtimeId ||
      revision !== card.revision ||
      !card.actions.includes(action) ||
      this.quitAndInstallInProgress ||
      this.pendingQuitAndInstallTimer ||
      isMacInstallRequested() ||
      this.localBuildSelectionInProgress ||
      this.pinnedBuildSelectionInProgress
    ) {
      throw new Error('update_changed')
    }
    const version = 'version' in status ? status.version : undefined
    const restart = cardRestarts(status, action)
    if (
      restart &&
      (!version ||
        version !== this.getPendingInstallVersion() ||
        this.holdUpdateForTeamPolicy(version))
    ) {
      throw new Error('update_changed')
    }
    this.consent.accept(revision, restart ? version : undefined)
    if (action === 'dismiss' && status.state === 'available') {
      await this.dismissVersion?.(status.version)
      if (this.currentStatus === status) {
        if (status.activeNudgeId) {
          this.dismissNudge()
        }
        this.dismissAvailableUpdate()
        this.sendToMainWindow('updater:cardDismissed', status.version)
      }
    } else if (action === 'snooze') {
      await this.snoozeRequiredUpdate()
    } else if (action === 'skipDelay') {
      this.checkForUpdatesFromMenu({ ignoreUpdateDelay: true })
    } else if (status.state === 'downloading') {
      this.cancelDownload(action === 'retry')
    } else if (!restart) {
      this.checkForUpdatesFromMenu()
    } else if (
      status.state === 'downloaded' ||
      (status.state === 'error' && status.retryAction === 'install')
    ) {
      this.quitAndInstall('card')
    } else {
      this.downloadUpdate()
      if (this.currentStatus === status) {
        this.consent.cancel()
        throw new Error('update_changed')
      }
    }
    return this.getRemoteServerUpdaterSnapshot(runtimeId)
  }
  getRemoteServerUpdaterSnapshot(runtimeId: string): RemoteServerUpdaterSnapshot {
    const snapshot = super.getRemoteServerUpdaterSnapshot(runtimeId)
    if (this.updateInstallMode === 'interactive') {
      snapshot.card = this.getCard()
    }
    return snapshot
  }

  checkForUpdates(): void {
    this.checkForUpdatesInBackground()
  }

  checkForUpdatesFromMenu(options?: UpdateCheckOptions): void {
    super.checkForUpdatesFromMenu(options)
  }

  downloadUpdate(automatic = false): void {
    super.downloadUpdate(automatic)
  }

  dismissNudge(): void {
    this.nudgeCampaign.dismiss()
  }

  dismissAvailableUpdate(): void {
    super.dismissAvailableUpdate()
  }

  protected publishDownloadStatus(status: UpdateStatus): void {
    if (status.state === 'downloading' && this.isRequiredTeamUpdate(status.version)) {
      this.sendStatus({ ...status, ...this.requiredUpdateStatusFields() })
      return
    }
    if (status.state === 'downloaded') {
      this.finishMacStaging()
      if (this.holdUpdateForTeamPolicy(status.version)) {
        return
      }
      if (this.consent.pending()) {
        if (
          this.quitAndInstallInProgress ||
          this.pendingQuitAndInstallTimer ||
          isMacInstallRequested()
        ) {
          return
        }
        if (this.consent.permits(status.version)) {
          this.sendStatus({ ...status, installing: true }, { force: true })
          this.quitAndInstall('card')
          return
        }
        this.consent.cancel()
        status = { ...status, automaticInstallHeld: true }
      }
      if (this.isRequiredTeamUpdate(status.version)) {
        this.publishRequiredDownload(status)
        return
      }
    }
    if (status.state !== 'downloaded' || status.version !== this.automaticDownloadVersion) {
      this.sendStatus(status)
      return
    }
    if (this.pendingQuitAndInstallTimer || this.quitAndInstallInProgress) {
      return
    }
    const automatic = this.isAutomaticDownloadAndInstallEnabled()
    this.sendStatus(automatic ? { ...status, installing: true } : status, { force: true })
    if (automatic) {
      this.quitAndInstall('automatic')
    }
  }
}
