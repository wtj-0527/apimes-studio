import { StyleSheet, Text, View } from 'react-native'
import { ArrowLeftRight, Cloud, RotateCw, Wifi, WifiOff, type AppIcon } from '../icons/app-icons'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import type { MobilePalette } from '../../theme/mobile-theme'
import { spacing, type } from '../../theme/mobile-theme'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import type { NetworkStatus } from '../../transport/connection/connection-route-status'
import { routeStatusLabel } from './route-status-label'

export { routeStatusLabel }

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
  detail,
  iconOnly = false,
  size = 12,
  variant = 'row'
}: {
  status: NetworkStatus
  detail?: string | null
  iconOnly?: boolean
  size?: number
  /** `nav` matches a bar's subtitle line; `row` a list row's. */
  variant?: 'row' | 'nav'
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const Icon = ROUTE_ICONS[status]
  const color = routeTone(status, colors)
  const route = routeStatusLabel(status, t)
  const label = detail ? `${route} · ${detail}` : route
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
