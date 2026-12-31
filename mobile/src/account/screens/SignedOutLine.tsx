import { Text, View } from 'react-native'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { layout, spacing, type } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { UpdateNeededText } from './UpdateNeededText'

/** Under the computers: why one that came with the sign-in can't be let in just now. */
export function OrcaUnreachableLine() {
  const t = useMobileTranslation()
  return (
    <QuietLine
      text={t('account.signIn.unreachable', 'Can’t reach APIMes. Check your internet connection.')}
    />
  )
}

/** Under the computers: why one of the account is not among them. */
export function UpdateNeededLine() {
  const styles = useThemedStyles(stylesSheet)
  return (
    <View style={styles.line}>
      <UpdateNeededText style={styles.text} />
    </View>
  )
}

function QuietLine({ text }: { text: string }) {
  const styles = useThemedStyles(stylesSheet)
  return (
    <View style={styles.line}>
      <Text style={styles.text} accessibilityLiveRegion="polite">
        {text}
      </Text>
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  line: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: layout.screenInset,
    paddingVertical: spacing.sm
  },
  text: { ...type.rowSubtitle, color: colors.textMuted }
}))
