import { ActivityIndicator, Text, View } from 'react-native'
import { MobileStateButton } from '../../components/feedback/MobileStateView'
import { useMobileTranslation, useMobileUiLocale } from '../../i18n/use-mobile-translation'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { useThemedStyles } from '../../theme/themed-styles'
import { formatPreviewByteLength } from '../preview/mobile-file-preview-response'
import { filePreviewStylesSheet } from '../preview/mobile-file-preview-styles'

/** A centred spinner, with how much has arrived once the size is known. */
export function MobileMediaDownloadProgress({
  bytes,
  total,
  loadingLabel,
  onCancel
}: {
  bytes: number
  total: number
  loadingLabel: string
  onCancel?: () => void
}) {
  const styles = useThemedStyles(filePreviewStylesSheet)
  const colors = useMobileColors()
  const t = useMobileTranslation()
  const locale = useMobileUiLocale()
  const progressPercent = total > 0 ? Math.min(100, Math.round((bytes / total) * 100)) : 0
  return (
    <View style={styles.state}>
      <ActivityIndicator color={colors.textSecondary} />
      <Text style={styles.stateText}>
        {total
          ? t('files.fileMediaPreview.downloading', 'Downloading {{bytes}} of {{total}}', {
              bytes: formatPreviewByteLength(bytes, t, locale),
              total: formatPreviewByteLength(total, t, locale)
            })
          : loadingLabel}
      </Text>
      {total > 0 ? (
        <View style={styles.progressTrack}>
          <View style={[styles.progressFill, { width: `${progressPercent}%` }]} />
        </View>
      ) : null}
      {onCancel ? (
        <MobileStateButton label={t('common.cancel', 'Cancel')} onPress={onCancel} />
      ) : null}
    </View>
  )
}
