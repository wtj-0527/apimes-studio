import { Pressable, type StyleProp, type ViewStyle } from 'react-native'
import type { AppIcon } from '../../../components/icons/app-icons'
import { feedback, radii } from '../../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../../theme/themed-styles'
import { useMobileColors } from '../../../theme/use-mobile-color-scheme'

// Page Pressables ignore hitSlop, so each round button is itself the 44pt target.
export const VIEWER_BUTTON_SIZE = 44

/** A round button over a full-screen viewer; disabled without `onPress`. */
export function ViewerButton({
  icon: Icon,
  label,
  onPress,
  style
}: {
  icon: AppIcon
  label: string
  onPress: (() => void) | null
  style?: StyleProp<ViewStyle>
}): React.JSX.Element {
  const colors = useMobileColors()
  const styles = useThemedStyles(viewerButtonStylesSheet)
  return (
    <Pressable
      style={({ pressed }) => [
        styles.button,
        style,
        !onPress && { opacity: feedback.disabledOpacity },
        pressed && { opacity: feedback.pressedOpacity }
      ]}
      onPress={onPress ?? undefined}
      disabled={!onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !onPress }}
    >
      <Icon size={22} color={colors.textPrimary} strokeWidth={2} />
    </Pressable>
  )
}

export const viewerButtonStylesSheet = themedStyleSheet((colors) => ({
  button: {
    width: VIEWER_BUTTON_SIZE,
    height: VIEWER_BUTTON_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.pill,
    backgroundColor: colors.bgRaised
  }
}))
