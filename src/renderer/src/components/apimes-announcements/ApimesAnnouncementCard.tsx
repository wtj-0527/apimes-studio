import { useState } from 'react'
import { Megaphone } from 'lucide-react'
import { Card } from '../ui/card'
import { Button } from '../ui/button'
import { NoticeCloseButton } from '../ui/notice-close-button'
import CommentMarkdown from '../comment-markdown/CommentMarkdown'
import { useTranslate } from '@/i18n/use-translate'
import { isApimesForkActive } from '../../../../shared/branding/apimes-fork-mode'
import { useApimesAnnouncements } from './use-apimes-announcements'

/** APIMes fork layer: apimes.com announcements in the notification stack, newest unread first.
 *  "Got it" marks it read for the account (the console's bell clears too); closing only hides it
 *  until the app restarts. */
export function ApimesAnnouncementCard(): React.JSX.Element | null {
  const t = useTranslate()
  const { unread, markRead } = useApimesAnnouncements(isApimesForkActive())
  const [hidden, setHidden] = useState<ReadonlySet<number>>(() => new Set())
  const shown = unread.filter((item) => !hidden.has(item.id))
  const current = shown[0]
  if (!current) {
    return null
  }
  return (
    <Card
      size="notice"
      className="relative"
      role="complementary"
      aria-labelledby="apimes-announcement-heading"
    >
      <NoticeCloseButton
        label={t('apimes.announcements.hide', 'Hide')}
        onClick={() => setHidden((ids) => new Set(ids).add(current.id))}
      />
      <div className="flex flex-col gap-2 p-3.5">
        <div className="flex items-center gap-2 pr-6">
          <Megaphone className="size-4 shrink-0 text-muted-foreground" />
          <h3 id="apimes-announcement-heading" className="min-w-0 truncate text-sm font-semibold">
            {current.title}
          </h3>
        </div>
        <div className="scrollbar-sleek max-h-48 overflow-y-auto">
          <CommentMarkdown
            content={current.content}
            variant="compact"
            className="text-xs leading-relaxed text-muted-foreground"
          />
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground">
            {shown.length > 1
              ? t('apimes.announcements.more', '{{count}} more', { count: shown.length - 1 })
              : null}
          </span>
          <Button size="sm" variant="secondary" onClick={() => markRead(current.id)}>
            {t('apimes.announcements.gotIt', 'Got it')}
          </Button>
        </div>
      </div>
    </Card>
  )
}
