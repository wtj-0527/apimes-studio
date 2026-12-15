// APIMes fork layer: the words Edit computer's APIMes Studio section uses for its states.
import type { Translate } from '../../../i18n/mobile-i18n'
import type { HostStudioUpdateBlock, HostStudioUpdateView } from './host-studio-update-view'

export function hostStudioUpdateFooter(
  view: HostStudioUpdateView,
  t: Translate
): string | undefined {
  switch (view.kind) {
    case 'unsupported':
      return hostStudioBlockLine(view.block, t)
    case 'offline':
      return t('apimes.hostUpdate.offline', 'Connect to the computer to check for updates.')
    case 'restarting':
      return t(
        'apimes.hostUpdate.restartingNote',
        'APIMes Studio on the computer is installing the update. The phone reconnects when it is back.'
      )
    case 'idle':
    case 'checking':
    case 'current':
    case 'available':
    case 'downloading':
    case 'downloaded':
    case 'updated':
    case 'failed':
      return undefined
  }
}

export function hostStudioBlockLine(block: HostStudioUpdateBlock, t: Translate): string {
  switch (block) {
    case 'host-too-old':
      return t(
        'apimes.hostUpdate.blockTooOld',
        'This computer’s APIMes Studio is too old to be updated from the phone. Update it on the computer once.'
      )
    case 'unpackaged-build':
      return t(
        'apimes.hostUpdate.blockDevBuild',
        'This computer runs a development build, which updates from its source, not from the phone.'
      )
    case 'updater-unavailable':
      return t(
        'apimes.hostUpdate.blockUpdater',
        'The computer’s updater isn’t available right now. Check for updates on the computer.'
      )
    case 'manual':
      return t(
        'apimes.hostUpdate.blockManual',
        'This computer’s APIMes Studio has to be updated on the computer itself.'
      )
    case 'policy':
      return t(
        'apimes.hostUpdate.blockPolicy',
        'Updates on this computer are turned off by its update policy.'
      )
  }
}

export function hostStudioUpdateFailureLine(error: string, t: Translate): string {
  switch (error) {
    case '':
      return t('host.updates.failedGeneric', 'The update stopped before it finished.')
    case 'remote_update_manual_required':
      return t('host.updates.failedManual', 'This computer has to be updated by hand.')
    case 'remote_update_not_available':
    case 'remote_update_status_unavailable':
    case 'remote_update_requested_version_unavailable':
      return t('host.updates.failedGone', 'The computer no longer offers this update.')
    case 'remote_update_download_incomplete':
    case 'remote_update_not_downloaded':
      return t('host.updates.failedDownload', 'The download was interrupted.')
    case 'remote_update_updater_timeout':
      return t('host.updates.failedTimeout', 'The computer stopped answering about the update.')
    case 'remote_update_reconnect_timeout':
      return t(
        'apimes.hostUpdate.notBack',
        'The computer hasn’t come back yet. It may still be installing.'
      )
    case 'host_not_connected':
      return t('host.updates.failedOffline', 'Lost the connection to the computer.')
    default:
      return error
  }
}
