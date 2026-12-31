import { Laptop, ScanQrCode } from '../../components/icons/app-icons'
import { ActivityIndicator, ScrollView, Text, View } from 'react-native'
import { SheetSecondaryButton } from '../../components/sheets/SheetSecondaryButton'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { spacing } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { accountTextStylesSheet } from './account-text-styles'
import { UpdateNeededText } from './UpdateNeededText'
import { useListedComputers } from '../computers/use-account-computers'
import { AccountComputers } from './AccountComputers'

// Stands in for the email so it can be bold inside the sentence.
const EMAIL_SLOT = '\uFFFC'

/** Home for a signed-in phone with no computer yet: the account's computers, or how to get one here. */
export function AccountNoComputer(props: {
  email: string
  unreachable: boolean
  updateNeeded: boolean
  onScanCode: () => void
}) {
  const t = useMobileTranslation()
  const text = useThemedStyles(accountTextStylesSheet)
  const styles = useThemedStyles(stylesSheet)
  const computers = useListedComputers()
  return (
    <>
      <ScrollView contentContainerStyle={styles.content}>
        {computers.length > 0 ? (
          <AccountComputers
            first
            toConnect
            computers={computers}
            title={t('account.computers.title', 'My computers')}
          />
        ) : (
          <OpenAComputer email={props.email} updateNeeded={props.updateNeeded} />
        )}
        {props.unreachable ? (
          <Text style={[text.message, styles.message]} accessibilityLiveRegion="polite">
            {t('account.signIn.unreachable', 'Can’t reach APIMes. Check your internet connection.')}
          </Text>
        ) : null}
      </ScrollView>
      <View style={styles.foot}>
        <SheetSecondaryButton
          icon={ScanQrCode}
          label={t('account.noComputer.scan', 'Scan QR code instead')}
          onPress={props.onScanCode}
        />
      </View>
    </>
  )
}

function OpenAComputer({ email, updateNeeded }: { email: string; updateNeeded: boolean }) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const text = useThemedStyles(accountTextStylesSheet)
  const styles = useThemedStyles(stylesSheet)
  const [before, after] = t(
    'account.noComputer.message',
    'Sign in there as {{email}} and it shows up here.',
    { email: EMAIL_SLOT }
  ).split(EMAIL_SLOT)
  return (
    <View style={styles.none}>
      <Laptop size={26} color={colors.textSecondary} strokeWidth={1.75} />
      <Text style={[text.largeTitle, styles.title]} accessibilityRole="header">
        {t('account.noComputer.title', 'Open APIMes Studio\non your computer')}
      </Text>
      <Text style={[text.message, styles.message]}>
        {before}
        <Text style={styles.email}>{email}</Text>
        {after}
      </Text>
      {updateNeeded ? (
        <View style={styles.update}>
          <UpdateNeededText style={[text.message, styles.updateText]} />
        </View>
      ) : null}
      <ActivityIndicator
        accessibilityLabel={t('account.noComputer.waiting', 'Waiting for your computer')}
        size="small"
        color={colors.textSecondary}
        style={styles.waiting}
      />
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  content: { paddingHorizontal: spacing.lg, paddingBottom: spacing.lg },
  none: { paddingTop: 72 },
  title: { marginTop: spacing.xl },
  message: { maxWidth: 310 },
  update: { marginTop: spacing.md },
  updateText: { marginTop: 0 },
  email: { fontWeight: '600', color: colors.textPrimary },
  waiting: { alignSelf: 'flex-start', marginTop: spacing.xxl },
  foot: { paddingHorizontal: spacing.lg, paddingBottom: spacing.lg }
}))
