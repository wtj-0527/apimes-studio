import { DesktopConnect } from '../desktop-dialog'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '../../../ui/dialog'
import { RuntimeHostAccessForm } from '../../../runtime-access/RuntimeHostAccessForm'
import type { RuntimeHostAccessFailure } from '../../../runtime-access/RuntimeHostAccessFailureAlert'

type RuntimeAddServerDialogProps = {
  connect?: (id: string, signal: AbortSignal) => Promise<boolean>
  open: boolean
  name: string
  accessLink: string
  busy: boolean
  failure: RuntimeHostAccessFailure | null
  onNameChange: (value: string) => void
  onAccessLinkChange: (value: string) => void
  onClose: () => void
  onCloseAutoFocus: (event: Event) => void
  onSubmit: (allowLoopback: boolean) => void
}

export function RuntimeAddServerDialog({
  connect,
  open,
  name,
  accessLink,
  busy,
  failure,
  onNameChange,
  onAccessLinkChange,
  onClose,
  onCloseAutoFocus,
  onSubmit
}: RuntimeAddServerDialogProps): React.JSX.Element {
  const t = useTranslate()
  const simple = connect && (!accessLink.trim() || /^[a-zA-Z0-9_-]{1,64}$/.test(accessLink.trim()))
  const takenNames = useAppStoreKey('runtimeEnvironments')
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          onClose()
        }
      }}
    >
      <DialogContent scrollable onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle>
            {connect
              ? t('desktopAccess.join', 'Connect computer')
              : t('auto.components.settings.serverList.addTitle', 'Add server')}
          </DialogTitle>
          <DialogDescription>
            {simple
              ? t(
                  'desktopAccess.hint',
                  'Copy the pairing code from “Share” on the other computer. Sign in to the same account on both computers.'
                )
              : t(
                  'auto.components.settings.serverList.addDescriptionShort',
                  'Paste the access link from Share this computer on the other machine.'
                )}
          </DialogDescription>
        </DialogHeader>
        {simple ? (
          open ? (
            <DesktopConnect
              value={accessLink}
              onChange={onAccessLinkChange}
              connect={connect}
              close={onClose}
            />
          ) : null
        ) : (
          <RuntimeHostAccessForm
            name={name}
            takenNames={takenNames}
            accessLink={accessLink}
            busy={busy}
            failure={failure}
            onNameChange={onNameChange}
            onAccessLinkChange={onAccessLinkChange}
            onCancel={onClose}
            onSubmit={onSubmit}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}
