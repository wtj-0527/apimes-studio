import { app } from 'electron'
import type { UpdateCheckVariant } from '../lifecycle/updater-types'
import { isApimesForkActive } from '../../../shared/branding/apimes-fork-mode'
import { resolveApimesReleaseFeed, setApimesManualInstall } from '../apimes-update-feed'
import { UpdaterReleaseFeed } from './updater-release-feed'

/** APIMes fork layer: every release check pins the newer build on APIMes Studio's download site
 *  (apimes-update-feed.ts) instead of resolving Orca's GitHub releases. */
export abstract class ApimesUpdaterReleaseFeed extends UpdaterReleaseFeed {
  protected override async pinDefaultReleaseFeed(
    variant: UpdateCheckVariant = 'default'
  ): Promise<'ready' | 'not-available'> {
    if (!isApimesForkActive()) {
      return super.pinDefaultReleaseFeed(variant)
    }
    const attemptId = this.activeUpdateCheckAttemptId
    const currentVersion = app.getVersion()
    const resolution = await resolveApimesReleaseFeed(currentVersion)
    // Timed-out preflight must never replace a newer attempt's feed.
    if (attemptId === null || !this.isActiveUpdateCheckAttempt(attemptId)) {
      return 'not-available'
    }
    this.clearPrereleaseFallbackContext()
    this.clearPublishingWindowLastGoodCheck()
    setApimesManualInstall(resolution)
    if (resolution.state === 'current') {
      return 'not-available'
    }
    console.info(`[updater] release feed pinned: current=${currentVersion} → ${resolution.url}`)
    this.pinTeamApprovedReleaseFeed(resolution.url, this.getTeamUpdatePolicy?.(), [
      resolution.version
    ])
    return 'ready'
  }
}
