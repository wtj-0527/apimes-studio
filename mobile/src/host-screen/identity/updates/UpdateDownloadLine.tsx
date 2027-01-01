import type { UpdateDownload } from '../../../../../src/shared/updater/update-status-types'
import { Text } from 'react-native'
import { TransferLine } from '../../../components/transfer/TransferLine'
import { spacing, type } from '../../../theme/mobile-theme'
import { useMobileColors } from '../../../theme/use-mobile-color-scheme'

/** An update's download; a host too old to say how many bytes arrived leaves only the percent. */
export function UpdateDownloadLine({
  download,
  percent
}: {
  download: UpdateDownload | undefined
  percent: number
}) {
  const colors = useMobileColors()
  const style = { ...type.countBadge, marginTop: spacing.xs, color: colors.textSecondary }
  return download?.transferred == null ? (
    <Text style={[style, { fontVariant: ['tabular-nums'] }]}>{`${percent}%`}</Text>
  ) : (
    <TransferLine
      bytes={download.transferred}
      total={download.total ?? 0}
      style={type.countBadge}
    />
  )
}
