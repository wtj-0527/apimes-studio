// Invites are found by a verified email, so an account without one is told so here, with the way to
// verify it, instead of an empty list.
import { useState } from 'react'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useSharedBotsNeedEmail } from '@/runtime/hosts/shared-bot-hosts/shared-bot-host-catalog'
import {
  dismissSharedBotEmailPrompt,
  useSharedBotEmailPromptShown
} from './shared-bot-email-dismissal'
import { VerifyEmailDialog } from './VerifyEmailDialog'

/** The sidebar's line, until it is dismissed. */
export function SharedBotEmailPrompt(): React.JSX.Element | null {
  const t = useTranslate()
  return useSharedBotEmailPromptShown() ? (
    <div className="flex shrink-0 items-start gap-1 py-1.5 pr-1 pl-3">
      <VerifyEmailLine className="flex-1" />
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={t('bots.share.email.dismiss', 'Dismiss')}
        onClick={dismissSharedBotEmailPrompt}
      >
        <X className="size-3.5" />
      </Button>
    </div>
  ) : null
}

/** Where an agent is shared: always there while the email isn't verified. */
export function SharingEmailNotice({
  className
}: {
  className?: string
}): React.JSX.Element | null {
  return useSharedBotsNeedEmail() ? <VerifyEmailLine className={className} /> : null
}

function VerifyEmailLine({ className }: { className?: string }): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  return (
    <div
      className={cn(
        'flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground',
        className
      )}
    >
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
