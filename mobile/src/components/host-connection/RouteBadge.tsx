import { StyleSheet, Text, View } from 'react-native'
import { ArrowLeftRight, Cloud, RotateCw, Wifi, WifiOff, type AppIcon } from '../icons/app-icons'
import type { Translate } from '../../i18n/mobile-i18n'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import type { MobilePalette } from '../../theme/mobile-theme'
import { spacing, type } from '../../theme/mobile-theme'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import type { NetworkStatus } from '../../transport/connection/connection-route-status'
import { mobileConnectionPathLabel } from '../../transport/connection/mobile-connection-path-label'

/** The one glyph each route has everywhere: Wi-Fi for LAN, arrows for P2P, a cloud for the relay. */
export const ROUTE_ICONS: Readonly<Record<NetworkStatus, AppIcon>> = {
  direct: Wifi,
  p2p: ArrowLeftRight,
  relay: Cloud,
  connecting: RotateCw,
  reconnecting: RotateCw,
  offline: WifiOff,
  auth: WifiOff,
  unknown: WifiOff,
  empty: WifiOff,
  loading: WifiOff
}

/** One name per route across the app: 局域网直连, 打洞直连, 优享中继, then what a down link is doing. */
export function routeStatusLabel(status: NetworkStatus, t: Translate): string {
  switch (status) {
    case 'direct':
      return mobileConnectionPathLabel('lan', t)
    case 'p2p':
      return mobileConnectionPathLabel('p2p', t)
    case 'relay':
      return mobileConnectionPathLabel('relay', t)
    case 'offline':
      return t('bots.list.offline', 'Offline')
    case 'auth':
      return t('diagnostics.connectionDiagnosticsView.status.authFailed', 'Needs pairing again')
    case 'connecting':
      return t('session.routeHelpers.connecting', 'Connecting')
    case 'reconnecting':
      return t('session.routeHelpers.reconnecting', 'Reconnecting')
    case 'empty':
      return t('diagnostics.connectionDiagnosticsView.noHosts', 'No paired hosts.')
    case 'loading':
      return t('common.loading', 'Loading…')
    default:
      return t('common.unknown', 'Unknown')
  }
}

/** A working route stays quiet grey; only a link that is down or dialing takes a colour. */
export function routeTone(status: NetworkStatus, colors: MobilePalette): string {
  switch (status) {
    case 'direct':
    case 'p2p':
    case 'relay':
      return colors.textSecondary
    case 'connecting':
    case 'reconnecting':
      return colors.statusAmberText
    case 'offline':
    case 'auth':
      return colors.statusRed
    default:
      return colors.textMuted
  }
}

/** A computer's route as an icon and its name; `iconOnly` keeps the name for screen readers. */
export function RouteBadge({
  status,
  iconOnly = false,
  size = 12,
  variant = 'row'
}: {
  status: NetworkStatus
  iconOnly?: boolean
  size?: number
  /** `nav` matches a bar's subtitle line; `row` a list row's. */
  variant?: 'row' | 'nav'
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const Icon = ROUTE_ICONS[status]
  const color = routeTone(status, colors)
  const label = routeStatusLabel(status, t)
  return (
    <View style={styles.badge} accessible accessibilityLabel={label}>
      <Icon size={size} color={color} />
      {iconOnly ? null : (
        <Text
          style={[variant === 'nav' ? styles.navLabel : styles.label, { color }]}
          numberOfLines={1}
        >
          {label}
        </Text>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  badge: { flexDirection: 'row', alignItems: 'center', gap: spacing.xxs + 1, flexShrink: 1 },
  label: { ...type.rowSubtitle, flexShrink: 1 },
  navLabel: { ...type.navSubtitle, flexShrink: 1 }
})
