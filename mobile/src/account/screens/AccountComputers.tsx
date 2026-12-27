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
import { phoneComputers } from '../computers/phone-computers'
import { useOpenComputer, type OpeningComputer } from '../computers/use-open-computer'
import { computerRefusalMessage } from './computer-refusal-message'

const REFRESH_MS = 10_000

/** The account's computers, read again while the screen is in front. */
export function useAccountComputers(): readonly ListedComputer[] {
  const { computers } = useSyncExternalStore(phoneComputers.subscribe, phoneComputers.getState)
  useFocusEffect(
    useCallback(() => {
      const refresh = () => void phoneComputers.refresh().catch(() => undefined)
      refresh()
      const timer = setInterval(refresh, REFRESH_MS)
      return () => clearInterval(timer)
    }, [])
  )
  return computers
}

/** Opens one of the account's computers, with the sheet that shows how it goes. */
export function useComputerOpening(): {
  open: (computer: ListedComputer) => void
  sheet: ReactNode
} {
  const router = useRouter()
  const { opening, open, close } = useOpenComputer(
    useCallback((hostId: string) => router.push(`/h/${hostId}`), [router])
  )
  const sheet = (
    <KeyedBottomDrawer sheet={opening} sheetKey={() => 'opening'} onClose={close}>
      {(shown) => (
        <OpeningSheet opening={shown} onScan={() => router.push('/pair-scan')} onClose={close} />
      )}
    </KeyedBottomDrawer>
  )
  return { open, sheet }
}

/** One row per computer; a tap connects this phone to it. */
export function AccountComputers({
  computers,
  title,
  first
}: {
  computers: readonly ListedComputer[]
  title?: string
  first?: boolean
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const { open, sheet } = useComputerOpening()
  return (
    <>
      <SettingsSection title={title} first={first} separatorInset={LIST_LEADING_INSET}>
        {computers.map((computer) => (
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
        ))}
      </SettingsSection>
      {sheet}
    </>
  )
}

function OpeningSheet({
  opening: { name, digits, refusal },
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
