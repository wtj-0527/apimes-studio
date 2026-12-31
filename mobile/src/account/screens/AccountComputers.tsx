import { useCallback, useSyncExternalStore, type ReactNode } from 'react'
import { ActivityIndicator, Text, View } from 'react-native'
import { useFocusEffect, useRouter } from 'expo-router'
import type { ListedComputer } from '../../../../src/shared/connector-computer-contract'
import { KeyedBottomDrawer } from '../../components/bottom-drawer/keyed-bottom-drawer'
import { Laptop } from '../../components/icons/app-icons'
import { LIST_LEADING_INSET, ListRow } from '../../components/list/ListGroup'
import { ConfirmContent } from '../../components/sheets/ConfirmModal'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { SettingsSection } from '../../settings/settings-screen-frame'
import { spacing, type } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { usePhoneAccountOn } from '../phone-account'
import { phoneComputers } from '../computers/phone-computers'
import type { RefusedComputer } from '../computers/open-listed-computer'
import { useOpenComputer, type OpeningComputer } from '../computers/use-open-computer'
import { computerRefusalMessage } from './computer-refusal-message'

/** The account's computers, read again while the screen is in front. */
export function useAccountComputers(refreshMs = 10_000): readonly ListedComputer[] {
  const signedInAs = usePhoneAccountOn()?.account?.email
  const { computers } = useSyncExternalStore(phoneComputers.subscribe, phoneComputers.getState)
  useFocusEffect(
    useCallback(() => {
      if (!signedInAs) {
        return undefined
      }
      const refresh = () => void phoneComputers.refresh().catch(() => undefined)
      refresh()
      const timer = setInterval(refresh, refreshMs)
      return () => clearInterval(timer)
    }, [refreshMs, signedInAs])
  )
  return computers
}

/** Opens one of the account's computers, with the sheet that shows how it goes. */
export function useComputerOpening(): {
  open: (computer: ListedComputer) => void
  repair: (computer: RefusedComputer) => void
  sheet: ReactNode
} {
  const router = useRouter()
  const scan = useCallback(() => router.push('/pair-scan'), [router])
  const { opening, open, repair, close } = useOpenComputer(
    useCallback((hostId: string) => router.push(`/h/${hostId}`), [router]),
    scan
  )
  const sheet = (
    <KeyedBottomDrawer sheet={opening} sheetKey={() => 'opening'} onClose={close}>
      {(shown) => <OpeningSheet opening={shown} onScan={scan} onClose={close} />}
    </KeyedBottomDrawer>
  )
  return { open, repair, sheet }
}

/** A computer of the account this phone hasn't connected to: its state, then what a tap does. */
export function ComputerToConnectRow({
  computer,
  onConnect
}: {
  computer: ListedComputer
  onConnect: (computer: ListedComputer) => void
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  return (
    <ListRow
      title={computer.name}
      emphasis="content"
      subtitle={
        computer.online
          ? t('account.computers.online', 'Online')
          : t('account.computers.offline', 'Offline')
      }
      subtitleNote={
        computer.online
          ? { text: t('account.computers.connect', 'Tap to connect'), color: colors.accentBlue }
          : {
              text: t('account.computers.notConnected', 'Not connected yet'),
              color: colors.textMuted
            }
      }
      leading={<Laptop size={21} color={colors.textMuted} />}
      navigates
      onPress={() => onConnect(computer)}
    />
  )
}

/** One row per computer; a tap connects this phone to it. */
export function AccountComputers({
  computers,
  title,
  first,
  toConnect = false
}: {
  computers: readonly ListedComputer[]
  title?: string
  first?: boolean
  /** The phone has none of them yet, so each row says a tap connects. */
  toConnect?: boolean
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const { open, sheet } = useComputerOpening()
  return (
    <>
      <SettingsSection title={title} first={first} separatorInset={LIST_LEADING_INSET}>
        {computers.map((computer) =>
          toConnect ? (
            <ComputerToConnectRow key={computer.computerId} computer={computer} onConnect={open} />
          ) : (
            <ListRow
              key={computer.computerId}
              title={computer.name}
              subtitle={
                computer.online
                  ? t('account.computers.online', 'Online')
                  : t('account.computers.offline', 'Offline')
              }
              leading={<Laptop size={18} color={colors.textSecondary} />}
              navigates
              onPress={() => open(computer)}
            />
          )
        )}
      </SettingsSection>
      {sheet}
    </>
  )
}

function OpeningSheet({
  opening: { name, digits, refusal, same },
  onScan,
  onClose
}: {
  opening: OpeningComputer
  onScan: () => void
  onClose: () => void
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  if (same) {
    return (
      <ConfirmContent
        title={t('account.open.sameTitle', 'Is this the same computer?')}
        message={t(
          'account.open.sameMessage',
          '{{name}} has an old offline entry. Merging keeps the one that connects, with its name, drafts and pins.',
          { name: same.name }
        )}
        confirmLabel={t('account.open.sameMerge', 'Yes, merge')}
        cancelLabel={t('account.open.sameNot', 'No')}
        onConfirm={() => same.answer(true)}
        onCancel={() => same.answer(false)}
      />
    )
  }
  const waiting = digits
    ? t(
        'account.open.allow',
        'Tap Allow on the computer. Check that it shows the same number and this phone’s name.'
      )
    : t('account.open.connecting', 'Connecting…')
  return (
    <ConfirmContent
      title={name}
      message={refusal ? computerRefusalMessage(refusal, t) : waiting}
      details={
        refusal ? null : (
          <View style={styles.wait} accessibilityLiveRegion="polite">
            {digits ? (
              <Text style={styles.digits} accessibilityLabel={digits.split('').join(' ')}>
                {digits}
              </Text>
            ) : (
              <ActivityIndicator size="small" color={colors.textSecondary} />
            )}
          </View>
        )
      }
      quietConfirm={!refusal}
      confirmLabel={t('account.open.scan', 'Scan a code instead')}
      cancelLabel={refusal ? t('common.close', 'Close') : t('common.cancel', 'Cancel')}
      onConfirm={onScan}
      onCancel={onClose}
    />
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  wait: { minHeight: 72, alignItems: 'center', justifyContent: 'center', marginTop: spacing.md },
  digits: {
    ...type.pageTitle,
    fontSize: 44,
    lineHeight: 54,
    letterSpacing: 6,
    fontVariant: ['tabular-nums'],
    color: colors.textPrimary
  }
}))
