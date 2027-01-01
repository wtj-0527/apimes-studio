import type { Translate } from '../../../i18n/mobile-i18n'
import type { UpdateDownload } from '../../../../../src/shared/updater/update-status-types'
import { type read, write } from './host-update-state'

type Update = ReturnType<typeof read>
type HostUpdateBanner = {
  message: string
  failed?: true
  percent?: number
  download?: UpdateDownload
}

export function dismissHostUpdate(key: string, notice: Update['updateNotice']) {
  write(key, (current) =>
    notice && current.updateNotice === notice
      ? { ...current, updateNotice: { ...notice, dismissed: true } }
      : current
  )
}

export function hostUpdateBanner(
  { snapshot, updateNotice }: Update,
  offline: boolean,
  t: Translate
): HostUpdateBanner | null {
  if (!updateNotice || updateNotice.dismissed) {
    return null
  }
  const { version } = updateNotice
  const status = snapshot?.status
  if (status?.state === 'error') {
    return {
      failed: true,
      message:
        status.failurePhase === 'download'
          ? t('host.updates.failedDownload', 'The download was interrupted.')
          : t('studioUpdate.failed', 'Update failed')
    }
  }
  if (
    status?.state === 'downloading' &&
    !('progressUnknown' in status) &&
    Number.isFinite(status.percent)
  ) {
    return {
      message: t('apimes.hostUpdate.downloading', 'Downloading {{version}}', { version }),
      percent: Math.min(100, Math.max(0, Math.round(status.percent))),
      ...(status.transferred == null ? {} : { download: status })
    }
  }
  if (status?.state === 'downloaded') {
    return {
      message: offline
        ? t(
            'host.updates.restartReconnect',
            'Restarting the desktop app. Reconnecting automatically…'
          )
        : t('host.updates.installingVersion', 'Installing {{version}}…', { version })
    }
  }
  return { message: t('host.updates.updatingTo', 'Updating to {{version}}…', { version }) }
}
