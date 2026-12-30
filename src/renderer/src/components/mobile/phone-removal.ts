import { useCallback, useRef } from 'react'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { useAppStore } from '@/store'
import { useConfirmationDialog } from '@/lib/confirmation/confirmation-dialog-context'
import { persistConfirmationSkipPreference } from '@/lib/confirmation/confirmation-skip-preference'
import type { PairedMobileDevice } from './paired-mobile-devices'

/** Asks before a phone is removed; always for one opened by sign-in, which stays signed in. */
export function useConfirmPhoneRemoval(): (
  devices: readonly PairedMobileDevice[],
  deviceId: string
) => Promise<boolean> {
  const confirm = useConfirmationDialog()
  // A second click while the question is still opening asks nothing more.
  const asking = useRef(false)
  return useCallback(
    async (devices, deviceId) => {
      const phone = devices.find((device) => device.deviceId === deviceId)
      if (!phone || asking.current) {
        return !phone
      }
      if (!phone.signedIn && useAppStore.getState().settings?.skipRemovePhoneConfirm) {
        return true
      }
      asking.current = true
      return await confirm({
        title: translate('auto.components.mobile.phoneRemoval.title', 'Remove {{deviceName}}?', {
          deviceName: phone.name
        }),
        description: phone.signedIn
          ? translate(
              'auto.components.mobile.phoneRemoval.description',
              'This only disconnects this computer. The phone stays signed in to APIMes Studio and has to be allowed here again to reconnect. If the phone is lost, delete it from My devices on the website to sign it out everywhere.'
            )
          : translate(
              'auto.components.mobile.phoneRemoval.pairedDescription',
              'It can’t connect until you pair it again.'
            ),
        confirmLabel: translate('auto.components.mobile.phoneRemoval.remove', 'Remove'),
        confirmVariant: 'destructive',
        dontAskAgain: phone.signedIn
          ? undefined
          : {
              onConfirmed: () => persistConfirmationSkipPreference('skipRemovePhoneConfirm')
            }
      }).finally(() => {
        asking.current = false
      })
    },
    [confirm]
  )
}

/** `unsaved`: a restart would not know of it yet. */
export function toastPhoneRemoved(unsaved?: true): void {
  if (unsaved) {
    toast.warning(
      translate('auto.components.mobile.phoneRemoval.unsaved', 'Phone removal isn’t saved yet'),
      {
        description: translate(
          'auto.components.mobile.phoneRemoval.unsavedDescription',
          'The phone is disconnected, but saving this failed. APIMes Studio keeps trying. If you quit before it is saved, the phone could reconnect without being allowed again.'
        )
      }
    )
    return
  }
  toast.success(translate('auto.components.mobile.phoneRemoval.removed', 'Phone removed'))
}

export function toastPhoneNotRemoved(): void {
  toast.error(
    translate('auto.components.mobile.phoneRemoval.notRemoved', 'Couldn’t remove the phone')
  )
}
