// Invites are found by a verified email, so an account without one is told so here, with the way to
// verify it, instead of an empty list.
import { useEffect, useId, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { useFieldError } from '@/components/ui/field-error'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useTranslate } from '@/i18n/use-translate'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { useSharedBotsNeedEmail } from '@/runtime/hosts/shared-bot-hosts/shared-bot-host-catalog'
import {
  ACCOUNT_EMAIL_CODE,
  type AccountEmailCodeResult,
  type AccountEmailConfirmResult
} from '../../../../../shared/apimes/account-email'
import { APIMES_STUDIO_WEBSITE_URL } from '../../../../../shared/apimes/apimes-studio-downloads'

type Translate = ReturnType<typeof useTranslate>
type Refusal =
  | Exclude<AccountEmailCodeResult['status'], 'sent'>
  | Exclude<AccountEmailConfirmResult['status'], 'verified'>

function refusalLine(t: Translate, refusal: Refusal): string {
  switch (refusal) {
    case 'no-email':
      return t(
        'bots.share.email.none',
        'This account has no email yet. Add one on the APIMes website, then try again.'
      )
    case 'too-often':
      return t('bots.share.email.tooOften', 'Too many tries. Wait a few minutes, then try again.')
    case 'signed-out':
      return t('bots.share.email.signedOut', 'Sign in to APIMes again, then try again.')
    case 'wrong-code':
      return t('bots.share.email.wrongCode', 'That code is wrong or has expired.')
    case 'failed':
      return t(
        'bots.share.email.failed',
        'Something went wrong. Check your connection and try again.'
      )
  }
}

export function SharedBotEmailPrompt(): React.JSX.Element | null {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  if (!useSharedBotsNeedEmail()) {
    return null
  }
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 px-3 py-1.5 text-xs text-muted-foreground">
      <span className="min-w-0 break-words">
        {t(
          'bots.share.email.prompt',
          'Verify your email once on this computer to use bots shared with you.'
        )}
      </span>
      <Button type="button" variant="link" size="inlineText" onClick={() => setOpen(true)}>
        {t('bots.share.email.open', 'Verify email')}
      </Button>
      {open ? <VerifyEmailDialog onClose={() => setOpen(false)} /> : null}
    </div>
  )
}

function VerifyEmailDialog({ onClose }: { onClose: () => void }): React.JSX.Element {
  const t = useTranslate()
  const inputId = useId()
  const [email, setEmail] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState<'sending' | 'checking' | null>('sending')
  const [refusal, setRefusal] = useState<Refusal | null>(null)
  const field = useFieldError(refusal === 'wrong-code' ? refusalLine(t, 'wrong-code') : null)

  const send = async (): Promise<void> => {
    setBusy('sending')
    setRefusal(null)
    const failed: AccountEmailCodeResult = { status: 'failed' }
    const result = (await window.api.sharedBotHosts.sendEmailCode?.().catch(() => failed)) ?? failed
    setBusy(null)
    if (result.status === 'sent') {
      setEmail(result.email)
      setCode('')
    } else {
      setRefusal(result.status)
    }
  }
  // Opening asks for the code; a remount in development must not mail a second one.
  const asked = useRef(false)
  useEffect(() => {
    if (!asked.current) {
      asked.current = true
      void send()
    }
  }, [])

  const confirm = async (): Promise<void> => {
    setBusy('checking')
    setRefusal(null)
    const failed: AccountEmailConfirmResult = { status: 'failed' }
    const result =
      (await window.api.sharedBotHosts.confirmEmailCode?.({ code }).catch(() => failed)) ?? failed
    setBusy(null)
    if (result.status === 'verified') {
      toast.success(t('bots.share.email.verified', 'Email verified'))
      onClose()
    } else {
      setRefusal(result.status)
    }
  }

  return (
    <Dialog open onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent size="form" busy={busy === 'checking'}>
        <DialogHeader>
          <DialogTitle>{t('bots.share.email.title', 'Verify your email')}</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {email
              ? t('bots.share.email.sent', 'Enter the 6-digit code we sent to {{email}}.', {
                  email
                })
              : busy === 'sending'
                ? t('bots.share.email.sending', 'Sending a code to your account’s email…')
                : t('bots.share.email.notSent', 'No code was sent.')}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault()
            if (ACCOUNT_EMAIL_CODE.test(code) && !busy) {
              void confirm()
            }
          }}
        >
          {email ? (
            <div className="space-y-1.5">
              <Label htmlFor={inputId}>{t('bots.share.email.code', 'Code')}</Label>
              <Input
                id={inputId}
                autoFocus
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                disabled={busy !== null}
                {...field.props}
                value={code}
                onChange={(event) => {
                  setCode(event.target.value.replace(/\D/g, ''))
                  setRefusal(null)
                }}
              />
              {field.hint}
            </div>
          ) : null}
          {refusal && refusal !== 'wrong-code' ? (
            <p role="status" className="text-xs text-muted-foreground">
              {refusalLine(t, refusal)}
            </p>
          ) : null}
          <DialogFooter>
            {refusal === 'no-email' ? (
              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  openAppHttpLink(APIMES_STUDIO_WEBSITE_URL, { destination: 'system' })
                }
              >
                {t('bots.share.email.website', 'Open website')}
              </Button>
            ) : null}
            <Button
              type="button"
              variant={email ? 'ghost' : 'default'}
              disabled={busy !== null}
              onClick={() => void send()}
            >
              {busy === 'sending' ? <Loader2 className="animate-spin" /> : null}
              {email || busy === 'sending'
                ? t('bots.share.email.again', 'Send again')
                : t('bots.share.email.retry', 'Try again')}
            </Button>
            {email ? (
              <Button type="submit" disabled={busy !== null || !ACCOUNT_EMAIL_CODE.test(code)}>
                {busy === 'checking' ? <Loader2 className="animate-spin" /> : null}
                {t('bots.share.email.confirm', 'Verify')}
              </Button>
            ) : null}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
