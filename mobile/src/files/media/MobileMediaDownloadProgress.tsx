import { ActivityIndicator, Text, View } from 'react-native'
import { TransferLine } from '../../components/transfer/TransferLine'
import { MobileStateButton } from '../../components/feedback/MobileStateView'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { useThemedStyles } from '../../theme/themed-styles'
import { transferPercent } from '../../../../src/shared/transfer-progress/transfer-words'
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
  return (
    <View style={styles.state}>
      <ActivityIndicator color={colors.textSecondary} />
      {total > 0 || bytes > 0 ? (
        <TransferLine bytes={bytes} total={total} align="center" />
      ) : (
        <Text style={styles.stateText}>{loadingLabel}</Text>
      )}
      {total > 0 ? (
        <View style={styles.progressTrack}>
          <View style={[styles.progressFill, { width: `${transferPercent(bytes, total)}%` }]} />
        </View>
      ) : null}
      {onCancel ? (
        <MobileStateButton label={t('common.cancel', 'Cancel')} onPress={onCancel} />
      ) : null}
    </View>
  )
}
