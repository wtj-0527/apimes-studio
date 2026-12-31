// @protected-copy: switching the default host and confirming server removal.
import { Loader2, Trash2 } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { ServerUnsavedTextsNotice } from '../../../sidebar/host-lifecycle/ServerUnsavedTextsNotice'
import { Button } from '../../../ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '../../../ui/dialog'
import { DialogError } from '../../../ui/dialog-parts'
import { useState } from 'react'
import { advanceServerRemoval, serverRemovalStep, type ServerRemovalState } from './server-removal'

export function RuntimeEnvironmentSwitchDialog({
  pendingSwitchValue,
  switchingValue,
  switchError,
  getEnvironmentLabel,
  onCloseAutoFocus,
  onOpenChange,
  onCancel,
  onConfirm
}: {
  pendingSwitchValue: string | null
  switchingValue: string | null
  switchError: string | null
  getEnvironmentLabel: (value: string) => string
  onCloseAutoFocus: (event: Event) => void
  onOpenChange: (open: boolean) => void
  onCancel: () => void
  onConfirm: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <Dialog open={pendingSwitchValue !== null} onOpenChange={onOpenChange}>
      <DialogContent size="confirm" scrollable onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle>
            {t('auto.components.settings.RuntimeEnvironmentsPane.6f303a89a3', 'Switch server')}
          </DialogTitle>
          <DialogDescription asChild>
            <div className="space-y-3">
              <p>
                {t(
                  'auto.components.settings.RuntimeEnvironmentsPane.b2290ed203',
                  'Orca will focus this host and load its projects. Existing terminals and browser tabs on other hosts stay alive.'
                )}
              </p>
              {pendingSwitchValue ? (
                <div className="rounded-md border border-border/70 bg-muted/35 px-3 py-2 text-xs">
                  <div>
                    {t('auto.components.settings.RuntimeEnvironmentsPane.05e0fc3ebf', 'Switch to')}
                  </div>
                  <div className="mt-0.5 font-medium break-words text-foreground">
                    {getEnvironmentLabel(pendingSwitchValue)}
                  </div>
                </div>
              ) : null}
            </div>
          </DialogDescription>
        </DialogHeader>
        {switchError ? <DialogError>{switchError}</DialogError> : null}
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onCancel} disabled={switchingValue !== null}>
            {t('auto.components.settings.RuntimeEnvironmentsPane.af53761f31', 'Cancel')}
          </Button>
          <Button size="sm" onClick={onConfirm} disabled={switchingValue !== null}>
            {switchingValue !== null ? <Loader2 className="animate-spin" /> : null}
            {t('auto.components.settings.RuntimeEnvironmentsPane.d2e00809e4', 'Switch')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function RuntimeEnvironmentRemoveDialog(
  props: ServerRemovalState & {
    environmentId: string
    name: string
    onClose: () => void
  }
): React.JSX.Element {
  const t = useTranslate()
  const [busy, setBusy] = useState<'confirm' | 'reconnect' | null>(null)
  const [failed, setFailed] = useState(false)
  const step = serverRemovalStep(props)
  const confirm = async (reconnect = false): Promise<void> => {
    if (busy) {
      return
    }
    setBusy(reconnect ? 'reconnect' : 'confirm')
    setFailed(false)
    try {
      const result = await advanceServerRemoval(props, reconnect)
      if (result === 'failed') {
        setFailed(true)
      }
      if (result === 'removed') {
        props.onClose()
      }
    } catch (error) {
      console.error('Server removal failed', error)
      setFailed(true)
    }
    setBusy(null)
  }
  const copy = {
    switch: [
      t(
        'auto.components.settings.serverList.switchFirst',
        'This is the default host. Switch to this computer before removing it.'
      ),
      t(
        'auto.components.settings.serverList.switchContinue',
        'Switch to this computer and continue'
      )
    ],
    stop: [
      t(
        'auto.components.settings.serverList.stopDescription',
        'Stopping the background service ends its terminals and removes the server from this list. The desktop app is unaffected.'
      ),
      t('auto.components.settings.serverList.stopRemove', 'Stop and remove')
    ],
    replaced: [
      t(
        'auto.components.settings.serverList.replacedDescription',
        'The service on this host was reinstalled or replaced. The original pairing is no longer valid.'
      ),
      t('auto.components.settings.serverList.forgetLocal', 'Forget on this computer only')
    ],
    forget: [
      t(
        'auto.components.settings.serverList.offlineDescription',
        'The server is unreachable. If you forget it here, the service may keep running on the host.'
      ),
      t('auto.components.settings.serverList.forgetLocal', 'Forget on this computer only')
    ],
    remove: [
      props.clearDefault
        ? t(
            'auto.components.settings.RuntimeEnvironmentsPane.removeForgottenWebDefault',
            'Removing this server also clears it as the default for new projects.'
          )
        : t(
            'auto.components.settings.serverList.removePairing',
            'Remove the saved pairing from this computer. The remote service will keep running.'
          ),
      t('auto.components.settings.RuntimeEnvironmentsPane.d25f0688b1', 'Remove')
    ],
    blocked: [
      t(
        'auto.components.settings.RuntimeEnvironmentsPane.removeDefaultServerRowMenuBlocked',
        'This server is the default host for new projects. Change the default from a server’s ⋯ menu before removing it.'
      )
    ],
    desktop: [
      t(
        'auto.components.settings.serverList.desktopRequired',
        'Open the desktop app to remove this server.'
      )
    ]
  }
  const [description, label] = copy[step]
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) {
          props.onClose()
        }
      }}
    >
      <DialogContent scrollable className="sm:max-w-md" showCloseButton={false}>
        <DialogHeader className="min-w-0">
          <DialogTitle size="compact" className="[overflow-wrap:anywhere]">
            {t('auto.components.settings.serverList.removeNamed', 'Remove {{host}}?', {
              host: props.name
            })}
          </DialogTitle>
          <DialogDescription className={failed && step === 'switch' ? 'sr-only' : undefined}>
            {description}
          </DialogDescription>
        </DialogHeader>
        {step === 'switch' ? null : (
          <ServerUnsavedTextsNotice environmentId={props.environmentId} />
        )}
        {failed ? (
          <p role="alert" className="text-sm text-destructive">
            {step === 'switch'
              ? t(
                  'auto.components.settings.serverList.switchFailed',
                  'Could not change the default host. Try switching again.'
                )
              : t(
                  'auto.components.settings.serverList.retryAction',
                  'Check the connection and retry the failed action.'
                )}
          </p>
        ) : null}
        <DialogFooter className="sm:flex-wrap">
          <Button variant="outline" disabled={!!busy} onClick={props.onClose}>
            {t('auto.components.settings.RuntimeEnvironmentsPane.af53761f31', 'Cancel')}
          </Button>
          {step === 'forget' ? (
            <Button disabled={!!busy} onClick={() => void confirm(true)}>
              {busy === 'reconnect' ? <Loader2 className="animate-spin" /> : null}
              {t('auto.components.settings.serverList.reconnectHost', 'Reconnect')}
            </Button>
          ) : null}
          {label ? (
            <Button
              key={step}
              className="h-auto min-h-8 max-w-full whitespace-normal"
              variant={step === 'switch' ? 'default' : 'destructive'}
              disabled={!!busy}
              onClick={() => void confirm()}
            >
              {busy === 'confirm' ? (
                <Loader2 className="animate-spin" />
              ) : step === 'switch' ? null : (
                <Trash2 />
              )}
              {label}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
