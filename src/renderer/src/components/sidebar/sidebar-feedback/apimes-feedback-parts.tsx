// APIMes fork layer: the feedback dialog's APIMes parts. Feedback becomes an APIMes support ticket
// of the signed-in account (src/main/apimes/feedback/apimes-feedback.ts), so the dialog points at
// APIMes's own channels instead of Orca's (its public feedback repository first, then tickets, X and
// Telegram) and says where replies arrive instead of showing a GitHub identity.
import { ExternalLink, Github, LifeBuoy, Send } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import {
  APIMES_FEEDBACK_REPO_URL,
  APIMES_TELEGRAM_URL,
  APIMES_TICKETS_URL,
  APIMES_X_URL
} from '../../../../../shared/apimes/apimes-studio-downloads'
import { openHelpLink } from '../chrome/help-link-open'

function XGlyph(): React.JSX.Element {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="size-3.5 fill-current">
      <path d="M18.901 1.153h3.68l-8.041 9.19L24 22.847h-7.406l-5.8-7.584-6.64 7.584H.474l8.6-9.83L0 1.153h7.594l5.243 6.932 6.064-6.932Zm-1.29 19.493h2.04L6.486 3.24H4.298l13.313 17.406Z" />
    </svg>
  )
}

export function ApimesFeedbackChannels(): React.JSX.Element {
  const t = useTranslate()
  const channels = [
    {
      url: APIMES_FEEDBACK_REPO_URL,
      icon: <Github className="size-3.5" />,
      label: t('apimes.feedback.publicGitHub', 'Public feedback (GitHub)')
    },
    {
      url: APIMES_TICKETS_URL,
      icon: <LifeBuoy className="size-3.5" />,
      label: t('apimes.feedback.tickets', 'Billing & account (tickets)')
    },
    { url: APIMES_X_URL, icon: <XGlyph />, label: t('apimes.feedback.followX', 'Follow on X') },
    {
      url: APIMES_TELEGRAM_URL,
      icon: <Send className="size-3.5" />,
      label: t('apimes.feedback.telegram', 'Telegram group')
    }
  ]
  return (
    <div className="space-y-2 rounded-md border border-border/70 bg-muted/30 p-3">
      <div className="text-xs font-medium text-foreground">
        {t('apimes.feedback.reachUs', 'Other ways to reach us')}
      </div>
      <div className="flex flex-wrap gap-2">
        {channels.map((channel) => (
          <Button
            key={channel.url}
            type="button"
            variant="outline"
            size="sm"
            className="h-8 text-xs"
            onClick={(event) => openHelpLink(channel.url, { event })}
          >
            {channel.icon}
            {channel.label}
            <ExternalLink className="size-3.5" />
          </Button>
        ))}
      </div>
    </div>
  )
}

export function ApimesFeedbackAccountNote(): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="min-h-9 rounded-md border border-border/70 bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
      {t(
        'apimes.feedback.accountNote',
        'Sent as a private APIMes support ticket of the account you signed in with, the place for billing, account and log-bearing issues; replies appear under Tickets on apimes.com. Signed out, your feedback is copied and the ticket page opens. Feature ideas and public bugs can also go to the public GitHub feedback.'
      )}
    </div>
  )
}
