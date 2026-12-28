import { ExternalLink, KeyRound } from 'lucide-react'
import { isMacUserAgent } from '@/app-shell/platform/user-agent-platform'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { formatBrowserPasskeyOriginLabel } from '../../../../../../shared/browser/prompts/browser-passkey-request'
import { BrowserPasskeyBannerFrame } from './BrowserPasskeyBannerFrame'

export function BrowserPasskeyRequestBanner({
  origin,
  onCancelPasskey,
  onOpenExternal,
  onDismiss,
  cancelling = false,
  opening = false,
  isMac = isMacUserAgent()
}: {
  origin: string
  onCancelPasskey: () => void
  onOpenExternal: (() => void) | null
  onDismiss: () => void
  cancelling?: boolean
  opening?: boolean
  isMac?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const hostLabel = formatBrowserPasskeyOriginLabel(origin)
  const title = hostLabel
    ? t('browser.passkey.notice.titleWithHost', '{{host}} is waiting for a passkey', {
        host: hostLabel
      })
    : t('browser.passkey.notice.title', 'This page is waiting for a passkey')
  const detail = isMac
    ? t(
        'browser.passkey.notice.macosDetail',
        "Touch ID and iCloud Keychain aren't available in Orca's browser."
      )
    : t(
        'browser.passkey.notice.systemDetail',
        "System passkeys aren't available in Orca's browser."
      )

  return (
    <BrowserPasskeyBannerFrame
      icon={<KeyRound className="size-4 text-status-warning" aria-hidden />}
      title={title}
      detail={detail}
      wide={onOpenExternal !== null}
      onDismiss={onDismiss}
    >
      <Button
        type="button"
        size="xs-notice"
        variant="outline"
        className="shrink-0"
        disabled={cancelling}
        onClick={onCancelPasskey}
      >
        {t('browser.passkey.notice.cancel', 'Cancel passkey')}
      </Button>
      {onOpenExternal ? (
        <Button
          type="button"
          size="xs-notice"
          variant="default"
          className="shrink-0"
          disabled={opening}
          onClick={onOpenExternal}
        >
          <ExternalLink className="size-3" aria-hidden />
          {t('browser.passkey.notice.openInBrowser', 'Open in browser')}
        </Button>
      ) : null}
    </BrowserPasskeyBannerFrame>
  )
}
