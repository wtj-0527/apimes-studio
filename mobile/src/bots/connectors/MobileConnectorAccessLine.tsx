// APIMes: the one line GitHub and webhook surfaces add while the computer's connector can't serve them.
// The phone never names the subscription, a trial or where to buy (connection-health.ts); the computer
// says the rest in Settings → Bots → Connectors.
import { Text, View } from 'react-native'
import type { ConnectorAccess } from '../../../../src/shared/bots/connector-access'
import { LIST_ROW_PADDING } from '../../components/list/ListGroup'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { spacing } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'

type Translate = ReturnType<typeof useMobileTranslation>

/** The host's connector isn't open: GitHub and webhooks aren't offered. Absent (an older host): as before. */
export function connectorClosed(access: ConnectorAccess | undefined): boolean {
  return access?.state === 'off'
}

/** Why GitHub and webhooks can't be set up from the phone now; null when they can. */
export function connectorHeldLine(
  access: ConnectorAccess | undefined,
  t: Translate
): string | null {
  switch (access?.state) {
    case 'trial-available':
    case 'plan-required':
    case 'lapsed':
      return t(
        'bots.connectorAccess.held',
        'This computer can’t receive GitHub events or webhooks right now. Check Settings → Bots → Connectors on the computer.'
      )
    case 'device-not-allowed':
      return t(
        'bots.connectorAccess.device',
        'GitHub event wakes aren’t open on this computer yet.'
      )
    case 'off':
    case 'signed-out':
    case 'needs-sign-in':
    case 'ok':
    case 'unreachable':
    case undefined:
      return null
  }
}

/** Every line a GitHub or webhook surface shows for the state, the retrying one included. */
export function connectorAccessLine(
  access: ConnectorAccess | undefined,
  t: Translate
): string | null {
  return access?.state === 'unreachable'
    ? t(
        'bots.connectorAccess.unreachable',
        'Can’t reach the connector service; the computer keeps retrying.'
      )
    : connectorHeldLine(access, t)
}

export function MobileConnectorAccessLine({
  access
}: {
  access: ConnectorAccess | undefined
}): React.JSX.Element | null {
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  const line = connectorAccessLine(access, t)
  if (!line) {
    return null
  }
  return (
    <View style={styles.line}>
      <View style={styles.dot} />
      <Text style={styles.text}>{line}</Text>
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  // As MobileGhSignedOutLine's settings note.
  line: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm - 2,
    paddingHorizontal: LIST_ROW_PADDING,
    paddingTop: spacing.sm
  },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.statusAmber },
  text: { flexShrink: 1, fontSize: 13, lineHeight: 18, color: colors.textSecondary }
}))
