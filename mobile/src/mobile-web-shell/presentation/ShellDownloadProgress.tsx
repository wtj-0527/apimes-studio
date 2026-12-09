import { intlLocaleFor } from '../../i18n/ui-intl-locale'
import type { HostDisplaySource } from '../../host-descriptors/use-host-display'
import { useMobileTranslation, useMobileUiLocale } from '../../i18n/use-mobile-translation'
import type { DownloadProgressFeed } from './download-progress-feed'
import { DownloadProgressBar, downloadedMegabytesCaption } from './DownloadProgressBar'
import type { MobileWebShellSessionState } from '../session/mobile-web-shell-session-contract'
import { ShellWaitingFrame } from './ShellWaitingFrame'

export function ShellDownloadProgress({
  state,
  feed
}: {
  state: Extract<MobileWebShellSessionState, { kind: 'fetching' }>
  feed: DownloadProgressFeed
  /** Kept for callers; the copy names the product, not the computer. */
  host: HostDisplaySource | null
}) {
  const t = useMobileTranslation()
  const intlLocale = intlLocaleFor(useMobileUiLocale())
  // Mes fork layer: name the product, never the computer (王总 12-10: only 「APIMes Studio」).
  const label = t('mes.webShell.loadingLatest', 'Loading the latest APIMes Studio')
  const caption = downloadedMegabytesCaption(state.receivedBytes, state.totalBytes, t, intlLocale)
  return (
    <ShellWaitingFrame
      label={label}
      indicator={
        <DownloadProgressBar
          feed={feed}
          receivedBytes={state.receivedBytes}
          totalBytes={state.totalBytes}
          accessibilityLabel={label}
          testID="mobile-web-shell-progress-bar"
        />
      }
      caption={caption}
    />
  )
}
