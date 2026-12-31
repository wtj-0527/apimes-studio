import { Pressable, Text } from 'react-native'
import {
  feedback,
  hitTarget,
  pressedStyle,
  radii,
  spacing,
  typography
} from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'

export function MobileChatFileNoticeAction({
  label,
  primary = false,
  disabled,
  onPress
}: {
  label: string
  primary?: boolean
  disabled: boolean
  onPress: () => void
}): React.JSX.Element {
  const styles = useThemedStyles(stylesSheet)
  return (
    <Pressable
      style={({ pressed }) => [
        styles.action,
        primary && styles.primary,
        pressed && pressedStyle,
        disabled && { opacity: feedback.disabledOpacity }
      ]}
      disabled={disabled}
      accessibilityRole="button"
      onPress={onPress}
    >
      <Text style={[styles.label, primary && styles.primaryLabel]}>{label}</Text>
    </Pressable>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  action: {
    minHeight: hitTarget,
    paddingHorizontal: spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.control,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.bgBase
  },
  primary: { borderColor: colors.textPrimary, backgroundColor: colors.textPrimary },
  label: { color: colors.textPrimary, fontSize: typography.bodySize, fontWeight: '500' },
  primaryLabel: { color: colors.bgBase }
}))
