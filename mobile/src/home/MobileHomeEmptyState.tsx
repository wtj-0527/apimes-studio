import { Clipboard, Laptop, ScanQrCode, UserRound } from '../components/icons/app-icons'
import { useState } from 'react'
import { ScrollView, View } from 'react-native'
import { usePhoneAccountOn } from '../account/phone-account'
import { needsUpdate } from '../account/computers/account-computers'
import { phoneComputers } from '../account/computers/phone-computers'
import { usePhoneComputersState } from '../account/computers/use-account-computers'
import { AccountUnreachable } from '../account/screens/AccountUnreachable'
import { MobileStateView } from '../components/feedback/MobileStateView'
import { AccountNoComputer } from '../account/screens/AccountNoComputer'
import { SheetPrimaryButton } from '../components/sheets/SheetPrimaryButton'
import { SheetSecondaryButton } from '../components/sheets/SheetSecondaryButton'
import { TextInputModal } from '../components/sheets/TextInputModal'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { spacing } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import { MobileHomeAppMoveBanner } from './MobileHomeAppMoveBanner'
import { MobileHomeTabEmpty } from './tabs/MobileHomeTabEmpty'
import { useRouteHandoff } from '../navigation/route-handoff'
import { MobileHomeSignedOutNotice } from './MobileHomeSignedOutNotice'

/** Feed with nothing paired: what to open on the computer, then Scan code or Paste code above the tabs. */
export function MobileHomeEmptyState(props: {
  contentMaxWidth: number
  isWideLayout: boolean
  /** The saved computers were read, so there really are none. */
  hostsRead: boolean
  onScanCode: () => void
  onPasteCode: (code: string) => void
}) {
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  const [pasting, setPasting] = useState(false)
  const router = useRouteHandoff()
  const signIn = usePhoneAccountOn()
  const offersSignIn = signIn !== null && !signIn.account
  const ScanButton = offersSignIn ? SheetSecondaryButton : SheetPrimaryButton
  const computers = usePhoneComputersState()
  const { list, problem } = computers
  const wide = props.isWideLayout && {
    maxWidth: props.contentMaxWidth,
    width: '100%' as const,
    alignSelf: 'center' as const
  }
  if (signIn?.account && props.hostsRead) {
    if (!list && !problem) {
      return <MobileStateView loading title={t('common.loading', 'Loading…')} />
    }
    if (problem === 'unreachable' && !list?.complete && !list?.computers.length) {
      return <AccountUnreachable onRetry={() => void phoneComputers.refresh()} />
    }
    return (
      <AccountNoComputer
        email={signIn.account.email}
        unreachable={problem === 'unreachable'}
        updateNeeded={needsUpdate([], computers)}
        onScanCode={props.onScanCode}
      />
    )
  }
  return (
    <>
      {/* Scrolls because a phone in landscape is shorter than the message and the buttons together. */}
      <ScrollView contentContainerStyle={[styles.content, wide]}>
        <MobileHomeAppMoveBanner />
        <MobileHomeSignedOutNotice />
        <MobileHomeTabEmpty
          centred
          icon={Laptop}
          title={t('home.emptyState.connectComputer', 'Connect your computer')}
          message={
            offersSignIn
              ? t(
                  'home.emptyState.signInOrScan',
                  'Sign in with the same account as on your computer. Or scan the code there, in Settings → Mobile.'
                )
              : t(
                  'home.emptyState.openSettingsMobile',
                  'Open APIMes on your computer, then Settings → Mobile.'
                )
          }
        />
      </ScrollView>
      <View style={[styles.foot, wide]}>
        {offersSignIn ? (
          <SheetPrimaryButton
            icon={UserRound}
            label={t('account.signIn.instead', 'Sign in without a code')}
            onPress={() => router.push('/sign-in')}
          />
        ) : null}
        <ScanButton
          icon={ScanQrCode}
          label={t('app.pairScan.scanCode', 'Scan code')}
          onPress={props.onScanCode}
        />
        <SheetSecondaryButton
          icon={Clipboard}
          label={t('app.pairScan.pasteCode', 'Paste code')}
          onPress={() => setPasting(true)}
        />
      </View>
      <TextInputModal
        visible={pasting}
        title={t('app.pairScan.pasteCodeTitle', 'Paste pairing code')}
        message={t(
          'app.pairScan.pasteCodeMessage',
          'Copy the code shown under the QR on your computer.'
        )}
        placeholder={t(
          'app.pairScan.pasteCodePlaceholder',
          'apimes-studio://pair?code=... or paste the code'
        )}
        onSubmit={(code) => {
          setPasting(false)
          props.onPasteCode(code)
        }}
        onCancel={() => setPasting(false)}
      />
    </>
  )
}

const stylesSheet = themedStyleSheet(() => ({
  content: { flexGrow: 1, paddingHorizontal: spacing.lg },
  foot: { gap: spacing.sm, paddingHorizontal: spacing.lg, paddingBottom: spacing.lg }
}))
