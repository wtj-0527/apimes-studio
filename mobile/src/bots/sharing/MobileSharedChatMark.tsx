import { Text, View, type StyleProp, type ViewStyle } from 'react-native'
import { Users } from '../../components/icons/app-icons'
import { type } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'

/** The people mark and whose shared chat it is, on one line that shortens before what is beside it. */
export function MobileSharedChatMark({
  label,
  icon = true,
  style
}: {
  label: string
  /** Off where the row's own icon already is the people mark. */
  icon?: boolean
  style?: StyleProp<ViewStyle>
}): React.JSX.Element {
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  return (
    <View style={[styles.mark, style]}>
      {icon ? <Users size={12} color={colors.textSecondary} /> : null}
      <Text style={styles.label} numberOfLines={1}>
        {label}
      </Text>
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  mark: { flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1, minWidth: 0 },
  label: { ...type.meta, flexShrink: 1, minWidth: 0, color: colors.textSecondary }
}))
