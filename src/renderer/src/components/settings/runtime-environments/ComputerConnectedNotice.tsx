import { useEffect } from 'react'
import { toast } from 'sonner'
import type { ConnectedComputer } from '#shared/apimes/desktop-remote'
import { translate } from '@/i18n/i18n'
import { desktopRequest, refreshDesktopAccess } from './desktop-access'

const SHOWN_MS = 20_000

async function remove({ id }: ConnectedComputer): Promise<void> {
  const { enabled, error } = await desktopRequest({ action: 'revoke', id })
  void refreshDesktopAccess()
  if (!enabled || error) {
    toast.error(
      translate(
        'computerConnected.removeFailed',
        'Couldn’t remove the computer. Try again in Settings → Remote Hosts.'
      )
    )
  }
}

/** Says that another computer of the account connected here. Nothing waits for an answer. */
export function ComputerConnectedNotice(): null {
  useEffect(
    () =>
      window.api.runtimeEnvironments.onComputerConnected?.((computer) => {
        const name =
          computer.name || translate('computerConnected.unnamed', 'A computer with no name')
        toast(
          translate('computerConnected.title', '{{name}} connected to this computer', { name }),
          {
            id: `computer-connected:${computer.id}`,
            duration: SHOWN_MS,
            action: {
              label: translate('computerConnected.remove', 'Disconnect and remove'),
              onClick: () => void remove(computer)
            }
          }
        )
      }),
    []
  )
  return null
}
