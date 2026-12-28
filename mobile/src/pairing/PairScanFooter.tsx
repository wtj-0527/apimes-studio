import { View, Pressable, Text, StyleSheet } from 'react-native'
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Clipboard as ClipboardIcon, UserRound } from '../components/icons/app-icons'
import { spacing, pressedStyle } from '../theme/mobile-theme'
import { useThemedStyles } from '../theme/themed-styles'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import {
  CAMERA_FOOT_FADE_HEIGHT,
  CAMERA_GROUND,
  CAMERA_INK,
  pairScanStylesSheet
} from '../pair-scan-styles'
export function PairScanFooter({
  label,
  onPaste,
  onSignIn,
  onContentHeight
}: {
  label: string
  onPaste: () => void
  /** Signing in connects without a code; absent while signed in or while sign-in is off. */
  onSignIn?: () => void
  /** From the hint down, which the reticle stays above. */
  onContentHeight: (height: number) => void
}) {
  const styles = useThemedStyles(pairScanStylesSheet)
  const t = useMobileTranslation()
  const insets = useSafeAreaInsets()
  return (
    <View
      style={[styles.cameraFoot, { paddingBottom: insets.bottom + spacing.lg }]}
      onLayout={(event) =>
        onContentHeight(event.nativeEvent.layout.height - CAMERA_FOOT_FADE_HEIGHT)
      }
    >
      <CameraFootFade />
      <Text style={styles.cameraHint}>
        {t('app.pairScan.pointAtCode', 'Point at the code in APIMes on your computer')}
      </Text>
      {onSignIn ? (
        <Pressable
          style={({ pressed }) => [
            styles.cameraPaste,
            styles.cameraSignIn,
            pressed && pressedStyle
          ]}
          onPress={onSignIn}
          accessibilityRole="button"
        >
          <UserRound size={17} color={CAMERA_GROUND} strokeWidth={2} />
          <Text style={[styles.cameraPasteLabel, styles.cameraSignInLabel]}>
            {t('account.signIn.instead', 'Sign in without a code')}
          </Text>
        </Pressable>
      ) : null}
      <Pressable
        style={({ pressed }) => [styles.cameraPaste, pressed && pressedStyle]}
        onPress={onPaste}
        accessibilityRole="button"
      >
        <ClipboardIcon size={17} color={CAMERA_INK} strokeWidth={2} />
        <Text style={styles.cameraPasteLabel}>{label}</Text>
      </Pressable>
    </View>
  )
}
// The camera never takes the app's theme: what sits on it is light text over a dark fade.
function CameraFootFade() {
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Svg width="100%" height="100%">
        <Defs>
          <LinearGradient id="pair-scan-foot-fade" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor="#000000" stopOpacity={0} />
            <Stop offset="1" stopColor="#000000" stopOpacity={0.6} />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#pair-scan-foot-fade)" />
      </Svg>
    </View>
  )
}
