// An invite email's link: the person confirms the account, the link proves its email, then the
// usual invite dialog asks for Accept or Decline.
import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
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
import {
  useSharedBotRequests,
  useSharedBotsNeedEmail
} from '@/runtime/hosts/shared-bot-hosts/shared-bot-host-catalog'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import type { AccountInviteProofResult } from '#shared/apimes/account-email'
import { OrcaCloudSignInDialogBody } from '../connectors/orca-cloud-sign-in'
import { useOrcaCloudSignedOut } from '../connectors/orca-cloud-signed-out'
import { closeBotShareLink } from './bot-share-receive-open'
import { SharedBotInviteDialog } from './SharedBotInviteDialog'
import { SharedBotRequestList } from './SharedBotRequestRows'
import { VerifyEmailDialog } from './VerifyEmailDialog'

type Refusal = Exclude<AccountInviteProofResult['status'], 'verified'>
type Step =
  | { kind: 'confirm'; busy: boolean; refusal: Refusal | null }
  | { kind: 'code' }
  | { kind: 'invites' }

function refusalLine(t: ReturnType<typeof useTranslate>, refusal: Refusal): string {
  switch (refusal) {
    case 'wrong-account':
      return t(
        'bots.share.inviteLink.wrongAccount',
        'This invite was sent to a different account. Sign in with that one, then open the link again.'
      )
    case 'link-ended':
      return t(
        'bots.share.inviteLink.ended',
        'This link has expired or was already used. Ask for a new invite.'
      )
    case 'unsupported':
      return t(
        'bots.share.inviteLink.unsupported',
        'This link can’t confirm your account right now.'
      )
    case 'disabled':
      return t('bots.share.inviteLink.disabled', 'Shared bots aren’t available for this account.')
    case 'too-often':
      return t('bots.share.email.tooOften', 'Too many tries. Wait a few minutes, then try again.')
    case 'signed-out':
      return t('bots.share.email.signedOut', 'Sign in to APIMes again, then try again.')
    case 'failed':
      return t(
        'bots.share.email.failed',
        'Something went wrong. Check your connection and try again.'
      )
  }
}

const RETRYABLE: ReadonlySet<Refusal> = new Set(['failed', 'too-often', 'signed-out'])

function Invites(): React.JSX.Element | null {
  const t = useTranslate()
  const requests = useSharedBotRequests()
  // As first shown: answering one of several keeps the list, answering the last closes it.
  const [shown] = useState(requests.length)
  const answered = shown > 0 && requests.length === 0
  useEffect(() => {
    if (answered) {
      closeBotShareLink()
    }
  }, [answered])
  if (answered) {
    return null
  }
  if (shown === 1) {
    return (
      <SharedBotInviteDialog
        request={requests[0]}
        open
        onOpenChange={(next) => !next && closeBotShareLink()}
      />
    )
  }
  return (
    <Dialog open onOpenChange={(next) => !next && closeBotShareLink()}>
      <DialogContent size="form">
        <DialogHeader>
          <DialogTitle>
            {shown === 0
              ? t('bots.share.inviteLink.noneTitle', 'Nothing to accept')
              : t('bots.share.inviteLink.severalTitle', 'Bots shared with you')}
          </DialogTitle>
          <DialogDescription>
            {shown === 0
              ? t(
                  'bots.share.inviteLink.none',
                  'The bot may no longer be shared with you, or you already accepted it.'
                )
              : t('bots.share.inviteLink.several', 'View each one to accept or decline it.')}
          </DialogDescription>
        </DialogHeader>
        <SharedBotRequestList requests={requests} />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={closeBotShareLink}>
            {t('bots.share.email.close', 'Close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function BotInviteLinkDialog({ token }: { token: string }): React.JSX.Element {
  const t = useTranslate()
  const signedOut = useOrcaCloudSignedOut()
  const account = useAppStoreKey('orcaProfileAuthStatus', (status) =>
    status?.state === 'connected' ? status.cloud?.email.trim() || status.cloud?.displayName : null
  )
  const needsEmail = useSharedBotsNeedEmail()
  const [step, setStep] = useState<Step>({ kind: 'confirm', busy: false, refusal: null })

  if (step.kind === 'code') {
    return <VerifyEmailDialog onClose={closeBotShareLink} />
  }
  if (step.kind === 'invites') {
    return <Invites />
  }

  const prove = async (): Promise<void> => {
    setStep({ kind: 'confirm', busy: true, refusal: null })
    const failed: AccountInviteProofResult = { status: 'failed' }
    const { status } =
      (await window.api.sharedBotHosts.proveByInvite?.({ token }).catch(() => failed)) ?? failed
    setStep(
      status === 'verified'
        ? { kind: 'invites' }
        : { kind: 'confirm', busy: false, refusal: status }
    )
  }
  const { busy, refusal } = step
  const title = t('bots.share.inviteLink.title', 'Open your invite')
  return (
    <Dialog open onOpenChange={(next) => !next && closeBotShareLink()}>
      <DialogContent
        size="form"
        busy={busy}
        // Opened by a link, nothing is chosen yet: no control starts focused.
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        {signedOut ? (
          <OrcaCloudSignInDialogBody
            title={title}
            reason={t(
              'bots.share.inviteLink.signIn',
              'Sign in with the account the invite email was sent to.'
            )}
            onCancel={closeBotShareLink}
          />
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>{title}</DialogTitle>
              <DialogDescription role="status" className="wrap-anywhere">
                {refusal
                  ? refusalLine(t, refusal)
                  : account
                    ? t(
                        'bots.share.inviteLink.confirm',
                        'You’re signed in as {{account}}. Continue with this account to see the bots shared with you.',
                        { account }
                      )
                    : null}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button type="button" variant="outline" disabled={busy} onClick={closeBotShareLink}>
                {t('bots.share.email.close', 'Close')}
              </Button>
              {refusal && refusal !== 'wrong-account' && needsEmail ? (
                <Button type="button" variant="outline" onClick={() => setStep({ kind: 'code' })}>
                  {t('bots.share.inviteLink.useCode', 'Email me a code instead')}
                </Button>
              ) : null}
              {!refusal || RETRYABLE.has(refusal) ? (
                <Button type="button" disabled={busy || !account} onClick={() => void prove()}>
                  {busy ? <Loader2 className="animate-spin" /> : null}
                  {refusal
                    ? t('bots.share.email.retry', 'Try again')
                    : t('bots.share.inviteLink.continue', 'Continue')}
                </Button>
              ) : null}
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
