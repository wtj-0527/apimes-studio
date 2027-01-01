import type { HostDisplaySource } from '../../host-descriptors/use-host-display'
import { TransferLine } from '../../components/transfer/TransferLine'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import type { DownloadProgressFeed } from './download-progress-feed'
import { DownloadProgressBar } from './DownloadProgressBar'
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
  // APIMes fork layer: name the product, never the computer (王总 12-10: only 「APIMes Studio」).
  const label = t('apimes.webShell.loadingLatest', 'Loading the latest APIMes')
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
      caption={<TransferLine bytes={state.receivedBytes} total={state.totalBytes} align="center" />}
    />
  )
}
