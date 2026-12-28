import type { ReactNode } from 'react'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'

/** Icon, title, detail and actions of a passkey notice under the page's toolbar. */
export function BrowserPasskeyBannerFrame({
  icon,
  title,
  detail,
  failed = false,
  wide,
  dismissDisabled = false,
  onDismiss,
  children
}: {
  icon: ReactNode
  title: string
  detail: string
  failed?: boolean
  /** Two actions need more room before they fit beside the text. */
  wide: boolean
  dismissDisabled?: boolean
  onDismiss: () => void
  children: ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const singleRowAlign = wide ? '@[660px]:items-center' : '@[500px]:items-center'
  const singleRowResetMargin = wide ? '@[660px]:mt-0' : '@[500px]:mt-0'
  return (
    // Why pl-3/pr-2: the icon aligns with the toolbar's back button, the × with its trailing edge.
    <div
      role="status"
      data-browser-passkey-banner="true"
      className="@container border-b border-border/60 bg-background py-2 pl-3 pr-2 text-[13px] text-foreground"
    >
      <div className={`flex items-start gap-2 ${singleRowAlign}`}>
        <span className={`mt-0.5 flex size-4 shrink-0 ${singleRowResetMargin}`}>{icon}</span>
        <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <div className="min-w-[180px] flex-1">
            <div className="font-medium leading-[18px] wrap-anywhere">{title}</div>
            <div
              className={`mt-0.5 text-xs leading-4 wrap-anywhere ${failed ? 'text-destructive' : 'text-muted-foreground'}`}
            >
              {detail}
            </div>
          </div>
          <div className="flex max-w-full shrink-0 flex-wrap items-center gap-1.5">{children}</div>
        </div>
        <Button
          type="button"
          size="icon-xs"
          variant="muted-field-icon"
          className={`-mt-0.5 shrink-0 ${singleRowResetMargin}`}
          disabled={dismissDisabled}
          onClick={onDismiss}
          aria-label={t('auto.components.browser.pane.BrowserPane.2fdca7df09', 'Dismiss')}
        >
          <X className="size-3.5" />
        </Button>
      </div>
    </div>
  )
}
