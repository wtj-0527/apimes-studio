import { app } from 'electron'
import { requiredMinimumVersion } from '../releases/updater-release-policy'
import {
  cardRestarts,
  updateCardActions,
  type CardRequest,
  type UpdateCardSnapshot
} from '../../../shared/updater/update-card'
import type { RemoteServerUpdaterSnapshot } from '../../../shared/remote-runtime/host-catalog/remote-server-update'
import type { UpdaterCollaborators } from '../updater-collaborators'
import type { RemoteServerUpdates } from './remote-server-updates'

/** What the update card shows and what its buttons do, on this computer and for paired ones. */
export class UpdaterCard {
  constructor(
    private readonly updater: UpdaterCollaborators,
    private readonly remote: Pick<RemoteServerUpdates, 'assertAvailable' | 'snapshot'>
  ) {}

  snapshot(): UpdateCardSnapshot {
    const { settings, consent, downloads } = this.updater
    const status = this.updater.status.current
    const version = 'version' in status ? status.version : undefined
    const policy = settings.teamPolicy()
    const restartVersion = consent.pending() ? version : undefined
    const blocked = status.state === 'downloading' ? !downloads.canCancel : !!restartVersion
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
      ...consent.describe(
        key,
        actions.some((action) => cardRestarts(status, action))
      ),
      ...(restartVersion ? { restartVersion } : {}),
      actions,
      mode: settings.effectiveMode(),
      preferences: {
        mode: settings.isTeamUpdatesDisabled()
          ? 'disabled'
          : policy?.forceUpdates
            ? 'forced'
            : requiredMinimumVersion(policy, app.getVersion()) !== undefined
              ? 'minimum'
              : 'editable',
        delayLocked: policy?.updateDelayDays !== undefined
      },
      delayDays: policy?.updateDelayDays ?? settings.updateDelayDays?.() ?? 0,
      dismissed:
        status.state === 'available' && !!version && settings.dismissedVersion() === version
    }
  }
  async run(runtimeId: string, request: CardRequest): Promise<RemoteServerUpdaterSnapshot> {
    const { action, revision } = request
    const {
      settings,
      consent,
      feed,
      status: publisher,
      teamRules,
      handoff,
      nudges,
      chosenBuilds,
      requiredRestart,
      checks,
      downloads,
      installs
    } = this.updater
    const status = publisher.current
    if (settings.installMode !== 'interactive') {
      throw new Error('remote_update_manual_required')
    }
    if (runtimeId !== '') {
      this.remote.assertAvailable()
    }
    const card = this.snapshot()
    if (
      request.runtimeId !== runtimeId ||
      revision !== card.revision ||
      !card.actions.includes(action) ||
      handoff.isAdmitted ||
      feed.isSelectingBuild
    ) {
      throw new Error('update_changed')
    }
    const version = 'version' in status ? status.version : undefined
    const restart = cardRestarts(status, action)
    if (
      restart &&
      (!version || version !== publisher.pendingInstallVersion() || teamRules.hold(version))
    ) {
      throw new Error('update_changed')
    }
    consent.accept(revision, restart ? version : undefined)
    if (action === 'dismiss' && status.state === 'available') {
      await settings.dismissVersion(status.version)
      if (publisher.current === status) {
        if (status.activeNudgeId) {
          nudges.dismiss()
        }
        chosenBuilds.dismiss()
        publisher.notifyWindow('updater:cardDismissed', status.version)
      }
    } else if (action === 'snooze') {
      await requiredRestart.snooze()
    } else if (action === 'skipDelay') {
      checks.checkFromMenu({ ignoreUpdateDelay: true })
    } else if (status.state === 'downloading') {
      downloads.cancel(action === 'retry')
    } else if (!restart) {
      checks.checkFromMenu()
    } else if (
      status.state === 'downloaded' ||
      (status.state === 'error' && status.retryAction === 'install')
    ) {
      installs.request('card')
    } else {
      downloads.download()
      if (publisher.current === status) {
        consent.cancel()
        throw new Error('update_changed')
      }
    }
    return this.remote.snapshot(runtimeId)
  }
}
