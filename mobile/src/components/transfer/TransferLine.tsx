import { useEffect, useState } from 'react'
import { Text, View, type StyleProp, type TextStyle } from 'react-native'
import {
  createTransferReadingHook,
  UNMEASURED
} from '../../../../src/shared/transfer-progress/transfer-reading-hook'
import { transferParts } from '../../../../src/shared/transfer-progress/transfer-words'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { typography } from '../../theme/mobile-theme'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'

const useTransferReading = createTransferReadingHook({ useEffect, useState })
const LINE_HEIGHT = 18

/** "17.0 / 140.0 MB · 12% · 2.3 MB/s · 53 s left" on one line. Where that doesn't fit, the size goes
 *  first, then the percent. Keep it mounted only while the transfer runs. */
export function TransferLine({
  bytes,
  total,
  percentOnly = false,
  align = 'left',
  style
}: {
  bytes: number
  /** 0 when unknown. */
  total: number
  /** The count is too rough just now to measure from. */
  percentOnly?: boolean
  align?: 'left' | 'center'
  style?: StyleProp<TextStyle>
}): React.JSX.Element {
  const colors = useMobileColors()
  const t = useMobileTranslation()
  const reading = useTransferReading(bytes, total)
  const { detail, done, amount } = transferParts(
    { bytes, total },
    percentOnly ? UNMEASURED : reading,
    t
  )
  const text: StyleProp<TextStyle> = [
    { fontSize: typography.metaSize, color: colors.textSecondary },
    style,
    { lineHeight: LINE_HEIGHT, fontVariant: ['tabular-nums'] }
  ]
  return (
    // Speed and time change every second, too often to be read out. Reversed, so what doesn't fit
    // wraps out of sight from the front.
    <View
      testID="transfer-line"
      accessible
      accessibilityLabel={done}
      style={{
        height: LINE_HEIGHT,
        alignSelf: 'stretch',
        overflow: 'hidden',
        flexDirection: 'row-reverse',
        flexWrap: 'wrap',
        alignContent: 'flex-start',
        justifyContent: align === 'center' ? 'center' : 'flex-end'
      }}
    >
      {detail ? (
        <Text style={[text, { maxWidth: '100%' }]} numberOfLines={1}>
          {detail}
        </Text>
      ) : null}
      <Text style={text}>{detail ? `${done} · ` : done}</Text>
      {amount ? <Text style={text}>{`${amount} · `}</Text> : null}
    </View>
  )
}
