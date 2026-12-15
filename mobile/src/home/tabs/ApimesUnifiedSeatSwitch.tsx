// APIMes fork layer: the 「通用 Key」 label and switch at the end of a Token Plan card's header.
import { Text, View } from 'react-native'
import { MobileSwitch } from '../../components/controls/MobileSwitch'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useThemedStyles } from '../../theme/themed-styles'
import { mobileHomeUsageStylesSheet } from './mobile-home-usage-styles'
import type { ApimesUnifiedSeatSwitch as SeatSwitch } from './use-apimes-unified-seat-switch'

export function ApimesUnifiedSeatSwitch(props: {
  seat: { orderNo: string; enabled: boolean }
  planName: string
  control: SeatSwitch
}): React.JSX.Element {
  const styles = useThemedStyles(mobileHomeUsageStylesSheet)
  const t = useMobileTranslation()
  const { orderNo, enabled } = props.seat
  const label = t('apimes.usage.unifiedSeat.label', 'Unified key')
  return (
    <View style={styles.unifiedSeat}>
      <Text style={styles.unifiedSeatLabel} numberOfLines={1}>
        {label}
      </Text>
      <MobileSwitch
        value={props.control.checked(orderNo, enabled)}
        disabled={props.control.pending(orderNo)}
        accessibilityLabel={`${label} · ${props.planName}`}
        onValueChange={(next) => props.control.change(orderNo, next)}
        testID="apimes-unified-seat-switch"
      />
    </View>
  )
}
