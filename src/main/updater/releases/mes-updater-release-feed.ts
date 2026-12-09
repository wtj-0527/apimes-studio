import { app } from 'electron'
import type { UpdateCheckVariant } from '../lifecycle/updater-types'
import { isMesForkActive } from '../../../shared/branding/mes-fork-mode'
import { resolveMesReleaseFeed, setMesManualInstall } from '../mes-update-feed'
import { UpdaterReleaseFeed } from './updater-release-feed'

/** Mes fork layer: every release check pins the newer build on APIMes Studio's download site
 *  (mes-update-feed.ts) instead of resolving Orca's GitHub releases. */
export abstract class MesUpdaterReleaseFeed extends UpdaterReleaseFeed {
  protected override async pinDefaultReleaseFeed(
    variant: UpdateCheckVariant = 'default'
  ): Promise<'ready' | 'not-available'> {
    if (!isMesForkActive()) {
      return super.pinDefaultReleaseFeed(variant)
    }
    const attemptId = this.activeUpdateCheckAttemptId
    const currentVersion = app.getVersion()
    const resolution = await resolveMesReleaseFeed(currentVersion)
    // Timed-out preflight must never replace a newer attempt's feed.
    if (attemptId === null || !this.isActiveUpdateCheckAttempt(attemptId)) {
      return 'not-available'
    }
    this.clearPrereleaseFallbackContext()
    this.clearPublishingWindowLastGoodCheck()
    setMesManualInstall(resolution)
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
