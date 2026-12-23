import { useEffect, useState } from 'react'
import { Text, View } from 'react-native'
import { HostRouteNoticeBanner } from '../../../components/host-connection/HostRouteNoticeBanner'
import { useMobileTranslation } from '../../../i18n/use-mobile-translation'
import { DownloadProgressBar } from '../../../mobile-web-shell/presentation/DownloadProgressBar'
import { createDownloadProgressFeed } from '../../../mobile-web-shell/presentation/download-progress-feed'
import { type as typography } from '../../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../../theme/themed-styles'
import { useHostClient } from '../../../transport/connection/host-client-hooks'
import { useHostUpdateDetails } from './use-host-orca-update'
import { dismissHostUpdate, hostUpdateBanner } from './host-update-banner'

export function HostUpdateBanner({ hostId }: { hostId: string }) {
  const update = useHostUpdateDetails(hostId)
  const { state } = useHostClient(hostId, { passive: true })
  const banner = hostUpdateBanner(update, state !== 'connected', useMobileTranslation())
  const styles = useThemedStyles(sheet)
  const [feed] = useState(createDownloadProgressFeed)
  const percent = banner?.percent
  useEffect(() => feed.publish((percent ?? 0) / 100), [feed, percent])
  if (!banner) {
    return null
  }
  return (
    <HostRouteNoticeBanner
      singleLine
      message={banner.message}
      tone={banner.failed ? 'failure' : 'notice'}
      onDismiss={() => dismissHostUpdate(hostId, update.updateNotice)}
      trailing={
        percent !== undefined && (
          <View style={styles.value}>
            <Text aria-hidden style={[styles.number, styles.reserve]}>
              100%
            </Text>
            <Text style={styles.number}>{percent}%</Text>
          </View>
        )
      }
      bottom={
        percent !== undefined && (
          <DownloadProgressBar
            fullWidth
            feed={feed}
            receivedBytes={percent}
            totalBytes={100}
            accessibilityLabel={banner.message}
          />
        )
      }
    />
  )
}
const sheet = themedStyleSheet((colors) => ({
  value: { alignItems: 'flex-end', justifyContent: 'center', flexShrink: 0 },
  number: { ...typography.footnote, color: colors.textSecondary, fontVariant: ['tabular-nums'] },
  reserve: { opacity: 0, height: 0 }
}))
