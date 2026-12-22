import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { useContext, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { ConfirmationDialogContext } from '../../dismiss/confirmation/confirmation-dialog-context'
import type { UpdateStatus } from '../../../../../shared/updater/update-status-types'
import {
  needsRestartConfirmation,
  updateImpactText,
  updateRestartLabel
} from '../../../../../shared/updater/update-card'

export function useUpdateRestart(status: UpdateStatus) {
  const t = useTranslate()
  const confirm = useContext(ConfirmationDialogContext)
  const [impact, setImpact] = useState<string | null>(null)
  const enabled =
    status.state === 'available'
      ? !status.externallyManaged
      : status.state === 'downloaded'
        ? !status.installing
        : status.state === 'downloading' || (status.state === 'error' && !!status.version)
  useEffect(() => {
    const card = window.api.updater.card
    if (!enabled || !card) {
      return
    }
    let active = true
    const refresh = () =>
      void card()
        .then((snapshot) => {
          if (active) {
            setImpact(updateImpactText(snapshot.card?.impact ?? null, t))
          }
        })
        .catch(() => {
          if (active) {
            setImpact(updateImpactText(null, t))
          }
        })
    refresh()
    const stop = installWindowVisibilityInterval({
      run: refresh,
      intervalMs: 5000,
      slowWhileUnfocused: true
    })
    return () => {
      active = false
      stop()
    }
  }, [enabled, t])
  async function request(quit = false) {
    const card = window.api.updater.card
    if (!card) {
      return status.state === 'available'
        ? window.api.updater.download()
        : window.api.updater.quitAndInstall()
    }
    const snapshot = await card()
    const preview = snapshot.card
    if (
      !preview ||
      snapshot.status.state !== status.state ||
      !('version' in snapshot.status) ||
      !('version' in status) ||
      snapshot.status.version !== status.version
    ) {
      toast.error(t('studioUpdate.changed', 'Update details changed. Review and try again.'))
      return
    }
    const label = quit ? t('updates.installOnQuit.quit', 'Quit Orca') : updateRestartLabel(t)
    if (
      needsRestartConfirmation(preview.impact) &&
      !(await confirm?.({
        title: label,
        description: updateImpactText(preview.impact, t),
        confirmLabel: label,
        initialFocus: 'cancel'
      }))
    ) {
      return
    }
    if (quit) {
      if ((await card()).card?.revision === preview.revision) {
        await window.api.app.quit()
      }
      return
    }
    await card({
      action: status.state === 'error' ? 'retry' : 'update',
      runtimeId: '',
      revision: preview.revision
    })
  }
  return { impact: enabled ? impact : null, request }
}
