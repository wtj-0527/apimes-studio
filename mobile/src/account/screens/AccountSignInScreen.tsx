import { useState } from 'react'
import { Text, useWindowDimensions, View } from 'react-native'
import { useRouter } from 'expo-router'
import { ApimesStudioLogo } from '../../components/icons/ApimesStudioLogo'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { radii, spacing } from '../../theme/mobile-theme'
import { useMobileColorScheme } from '../../theme/use-mobile-color-scheme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { phoneAccount, type SignInResult } from '../phone-account'
import { AccountButton } from './AccountButton'
import { AccountError } from './AccountError'
import { AccountPageFrame } from './AccountPageFrame'
import { accountTextStylesSheet } from './account-text-styles'
import { signInProblem } from './sign-in-problem'
import { useSignInScreen } from './use-leave-for-home'

/** Three lines, with their gap above. */
const PROBLEM_HEIGHT = 62

export function AccountSignInScreen() {
  const t = useMobileTranslation()
  const router = useRouter()
  const text = useThemedStyles(accountTextStylesSheet)
  const styles = useThemedStyles(stylesSheet)
  const on = useSignInScreen()
  const dark = useMobileColorScheme() === 'dark'
  const { fontScale } = useWindowDimensions()
  const [pending, setPending] = useState(false)
  // Undefined until something is tapped here, so a problem from before the app closed shows first.
  const [ended, setEnded] = useState<SignInResult | null>()
  if (!on) {
    return null
  }

  const signIn = async () => {
    setPending(true)
    setEnded(null)
    const result = await phoneAccount.signIn().catch(() => 'failed' as const)
    setPending(false)
    setEnded(result)
  }
  const last = ended === undefined ? on.lastProblem : ended
  const problem = last && signInProblem(last, t)

  return (
    <AccountPageFrame
      centred
      onBack={() => router.back()}
      onTouchStart={() => setEnded(null)}
      foot={
        <View style={styles.actions}>
          <AccountButton
            tone="primary"
            label={t('account.signIn.continue', 'Continue in browser')}
            pending={pending}
            onPress={() => void signIn()}
          />
          <AccountButton
            label={t('account.start.scan', 'Scan QR code')}
            disabled={pending}
            onPress={() => router.push('/pair-scan')}
          />
        </View>
      }
    >
      <View style={styles.space} />
      <View style={dark && styles.logoTile}>
        <ApimesStudioLogo size={38} />
      </View>
      <Text style={[text.title, text.centred, styles.title]} accessibilityRole="header">
        {t('account.signIn.title', 'Sign in to APIMes')}
      </Text>
      <Text style={[text.message, text.centred]}>
        {t(
          'account.signIn.message',
          'Use the same account as on your computer to connect without a code.'
        )}
      </Text>
      {/* Room for the message is always there, so nothing moves when it appears. */}
      <View style={[styles.space, { minHeight: PROBLEM_HEIGHT * fontScale }]}>
        {problem ? <AccountError centred message={problem} /> : null}
      </View>
    </AccountPageFrame>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  // The mark is dark, so it needs a light ground in dark mode.
  logoTile: {
    padding: spacing.sm,
    borderRadius: radii.tile,
    backgroundColor: colors.surfaceBright
  },
  title: { marginTop: spacing.lg },
  space: { flexGrow: 1, flexBasis: 0, alignSelf: 'stretch' },
  actions: { gap: 10 }
}))
