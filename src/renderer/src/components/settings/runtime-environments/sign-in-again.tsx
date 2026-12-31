import { useState } from 'react'
import { OrcaSignInWaitNotice } from '@/components/orca-profiles/OrcaSignInProgress'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import { appStoreActions } from '@/store/actions'
import { useAppStoreKey } from '@/store/use-app-store-keys'

/** Names what signing in again disconnects, before it does. */
export function SignInAgainDialog({
  connected,
  onOpenChange,
  onConfirm
}: {
  connected: readonly string[]
  onOpenChange: (open: boolean) => void
  onConfirm: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t('desktopAccess.signInAgainTitle', 'Sign in again on this computer?')}
          </DialogTitle>
          <DialogDescription>
            {connected.length
              ? t(
                  'desktopAccess.signInAgainConfirm',
                  'This disconnects the computers below. You can then reconnect each with one click; names, drafts and pins stay.'
                )
              : t(
                  'desktopAccess.signInAgainNone',
                  'No other computer is connected, so none is affected.'
                )}
          </DialogDescription>
        </DialogHeader>
        {connected.length ? (
          <ul className="scrollbar-sleek max-h-48 list-disc space-y-1 overflow-y-auto ps-5 text-sm">
            {connected.map((name) => (
              <li key={name} className="wrap-anywhere">
                {name}
              </li>
            ))}
          </ul>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t('desktopAccess.cancel', 'Cancel')}
          </Button>
          <Button type="button" onClick={onConfirm}>
            {t('desktopAccess.signInAgainButton', 'Sign in again')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function SignInAgain({
  connected,
  onSignedIn
}: {
  connected: readonly string[]
  onSignedIn: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [confirming, setConfirming] = useState(false)
  const signingIn = useAppStoreKey('orcaProfileSignInProgress', Boolean)
  const signIn = async (): Promise<void> => {
    setConfirming(false)
    if ((await appStoreActions.connectCurrentOrcaProfile())?.status === 'connected') {
      onSignedIn()
    }
  }
  return (
    <div className="space-y-2 pt-1 text-foreground">
      <p>
        {t(
          'desktopAccess.signInAgain',
          'To connect with one click, sign in again on this computer. Computers already connected keep working until you do. You can also use a pairing code.'
        )}
      </p>
      <Button
        type="button"
        size="xs"
        variant="outline"
        disabled={signingIn}
        onClick={() => setConfirming(true)}
      >
        {t('desktopAccess.signInAgainButton', 'Sign in again')}
      </Button>
      <OrcaSignInWaitNotice />
      {confirming ? (
        <SignInAgainDialog
          connected={connected}
          onOpenChange={setConfirming}
          onConfirm={() => void signIn()}
        />
      ) : null}
    </div>
  )
}
