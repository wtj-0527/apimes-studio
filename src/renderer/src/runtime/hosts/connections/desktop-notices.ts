import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import type { DesktopNotice } from '../../../../../shared/remote-runtime/control/remote-runtime-shared-control-types'

export function desktopNoticeText(notice: DesktopNotice, t = translate) {
  switch (notice) {
    case 'waiting':
      return t('desktopAccess.waiting', 'Still reconnecting')
    case 'restoring':
      return t('desktopAccess.restoring', 'Reconnecting to your computer…')
    case 'unknown':
      return t(
        'desktopAccess.unknown',
        'Connection lost. Check the result of your last action before trying again.'
      )
    case 'denied':
      return t(
        'desktopAccess.accessEnded',
        'Connection disabled. Check your account, or allow access again on the other computer.'
      )
    case 'control':
      return t(
        'desktopAccess.control',
        'Your connection is working. The backup route is being restored.'
      )
  }
}
export function desktopNotices() {
  const t = translate
  const visible = new Map<string, DesktopNotice>()
  return {
    update(environmentId: string, notice?: DesktopNotice) {
      const previous = visible.get(environmentId)
      if (previous === notice) {
        return
      }
      const id = `desktop-link-${environmentId}`
      if (!notice || notice === 'control') {
        visible.delete(environmentId)
        if (previous === 'restoring' || previous === 'waiting') {
          toast.dismiss(id)
        }
        return
      }
      visible.set(environmentId, notice)
      const title = desktopNoticeText(notice)
      if (notice === 'unknown' || notice === 'denied') {
        toast.warning(title, { id, duration: 15000 })
        return
      }
      if (notice === 'restoring') {
        toast.loading(title, { id, duration: Infinity })
        return
      }
      const api = window.api.runtimeEnvironments
      toast.message(title, {
        id,
        duration: Infinity,
        description: t(
          'desktopAccess.waitingHint',
          'Check the network on both computers. You can keep editing while you wait.'
        ),
        action: {
          label: t('desktopAccess.retryPath', 'Retry now'),
          onClick: (event) => {
            event.preventDefault()
            void api.desktopRemote?.({ action: 'retryPath', environmentId })
          }
        },
        cancel: {
          label: t('desktopAccess.stopPath', 'Disconnect'),
          onClick: () => {
            void api.disconnect({ selector: environmentId })
          }
        }
      })
    },
    dispose() {
      for (const id of visible.keys()) {
        toast.dismiss(`desktop-link-${id}`)
      }
      visible.clear()
    }
  }
}
