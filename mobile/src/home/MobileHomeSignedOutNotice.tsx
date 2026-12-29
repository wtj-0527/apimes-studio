import { useRouter } from 'expo-router'
import { Pressable, Text, View } from 'react-native'
import { phoneAccount, usePhoneAccountOn } from '../account/phone-account'
import { X } from '../components/icons/app-icons'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { pressedStyle, radii, spacing } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import { useMobileColors } from '../theme/use-mobile-color-scheme'

const TARGET = 44
const DISMISS_GLYPH = 16

/** What a signed-out phone's owner should know: the service ended it, or did not hear of it. */
export function MobileHomeSignedOutNotice() {
  const router = useRouter()
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const on = usePhoneAccountOn()
  if (!on || on.account || !(on.endedByService || on.signOutUnconfirmed)) {
    return null
  }
  const [title, message] = on.endedByService
    ? [
        t('account.endedByService.title', 'This phone was signed out'),
        t(
          'account.endedByService.message',
          'APIMes ended its sign-in, for example because it was removed from My devices on the website or the password was changed.'
        )
      ]
    : [
        t('account.unsentSignOut.title', 'Signed out on this phone only'),
        t(
          'account.unsentSignOut.message',
          'APIMes could not confirm the sign-out. If this phone is still in My devices on the website, delete it there.'
        )
      ]
  return (
    <View style={styles.card} accessibilityLiveRegion="polite">
      <View style={styles.text}>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.message}>{message}</Text>
        <Pressable
          accessibilityRole="button"
          style={({ pressed }) => [styles.action, pressed && pressedStyle]}
          onPress={() => router.push('/sign-in')}
        >
          <Text style={styles.link}>{t('account.endedByService.signIn', 'Sign in again')}</Text>
        </Pressable>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('components.hostRouteNoticeBanner.dismissNotice', 'Dismiss notice')}
        style={({ pressed }) => [styles.dismiss, pressed && pressedStyle]}
        onPress={() => phoneAccount.dismissEnded()}
      >
        <X size={DISMISS_GLYPH} color={colors.textMuted} />
      </Pressable>
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  card: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginTop: spacing.xs,
    marginBottom: spacing.sm,
    paddingTop: spacing.md,
    paddingLeft: 14,
    borderRadius: radii.surface,
    backgroundColor: colors.sheetGroup
  },
  text: { flex: 1, minWidth: 0 },
  title: { fontSize: 16, lineHeight: 21, fontWeight: '600', color: colors.textPrimary },
  message: { fontSize: 14, lineHeight: 19, color: colors.textSecondary, marginTop: 1 },
  action: { minHeight: TARGET, alignSelf: 'flex-start', justifyContent: 'center' },
  link: { fontSize: 14, lineHeight: 19, fontWeight: '500', color: colors.accentBlue },
  dismiss: {
    minWidth: TARGET,
    minHeight: TARGET,
    marginTop: -spacing.md,
    alignItems: 'center',
    justifyContent: 'center'
  }
}))
