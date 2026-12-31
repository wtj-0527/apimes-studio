// APIMes fork layer: what a finished, cancelled or removed update download does here.
import type { UpdateCheckOptions, UpdateStatus } from '../../../shared/updater/update-status-types'
import { isPrunedReleaseDownload } from '../apimes-pruned-release-download'
import type { UpdateCheckRun } from '../checks/update-check-run'
import type { UpdateCheckSchedule } from '../checks/update-check-schedule'
import type { InstallHandoff } from '../install/install-handoff'
import type { InstallPreparation } from '../install/install-preparation'
import type { InstallRequests } from '../install/install-requests'
import type { MacStagingWatch } from '../install/mac-staging-watch'
import type { QuitTimeInstall } from '../install/quit-time-install'
import type { RequiredTeamRestart } from '../install/required-team-restart'
import { isMacInstallRequested } from '../mac-install/updater-mac-install'
import type { UpdateFeed } from '../releases/update-feed'
import { recordUpdaterLifecycle } from '../updater-lifecycle-diagnostics'
import type { AvailableUpdate } from './available-update'
import type { TeamUpdateRules } from './team-update-rules'
import type { UpdateConsent } from './update-consent'
import type { ActiveDownload } from './update-download-attempt'
import type { UpdateStatusPublisher } from './update-status-publisher'
import type { UpdaterSettings } from './updater-settings'

export type UpdateDownloadsDeps = {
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
  recheck: (options?: UpdateCheckOptions) => void
}

export function updaterIsBusy({
  feed,
  available,
  macStaging,
  handoff
}: UpdateDownloadsDeps): boolean {
  return (
    feed.isSelectingBuild ||
    handoff.isAdmitted ||
    macStaging.version !== null ||
    available.isDownloadInFlight
  )
}

/** What a cancelled download goes back to showing. */
export function offerBeforeDownload(
  current: UpdateStatus,
  version: string
): Extract<UpdateStatus, { state: 'available' }> {
  return current.state === 'available' ? current : { state: 'available', version, changelog: null }
}

export function publishFinishedDownload(
  updater: UpdateDownloadsDeps,
  download: Extract<UpdateStatus, { state: 'downloaded' }>
): void {
  const { settings, available, status, teamRules, requiredRestart, handoff, installs, consent } =
    updater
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
  if (handoff.isRequested) {
    return
  }
  const automatic =
    available.isAutomaticDownload(download.version) &&
    settings.isAutomaticDownloadAndInstallEnabled()
  status.send(automatic ? { ...download, installing: true } : download, { force: automatic })
  // APIMes: an automatic download restarts into the update once nothing is running.
  if (automatic) {
    installs.request('automatic')
  }
}

export function failedOnRemovedRelease(
  attempt: ActiveDownload,
  message: string | undefined
): message is string {
  return (
    message !== undefined &&
    !attempt.localBuild &&
    !attempt.pinnedBuild &&
    isPrunedReleaseDownload(message)
  )
}

/** The attempt it cancelled, or null with nothing to cancel. */
export function cancelDownload(
  { status, consent }: UpdateDownloadsDeps,
  attempt: ActiveDownload | null,
  retry: boolean
): ActiveDownload | null {
  if (status.current.state === 'downloading' && !retry && !isMacInstallRequested()) {
    consent.cancel()
  }
  if (!attempt?.token || attempt.cancelled || status.current.state !== 'downloading') {
    return null
  }
  attempt.cancelled = retry ? 'retry' : 'stop'
  recordUpdaterLifecycle('download_cancelled', { version: attempt.version, retry })
  attempt.token.cancel()
  return attempt
}

/** Offers the update again; true when it was cancelled to start over. */
export function showCancelledDownload(
  { available, status }: UpdateDownloadsDeps,
  attempt: ActiveDownload
): boolean {
  available.endDownload()
  available.clearAutomaticDownload()
  if (attempt.cancelled === 'retry') {
    status.rewind(attempt.from)
    return true
  }
  status.send(attempt.from, { force: true })
  return false
}
