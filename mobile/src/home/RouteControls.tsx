import { Alert, Switch, Text, View } from 'react-native'
import { useSyncExternalStore } from 'react'
import { Wifi, Cloud, ArrowLeftRight, WifiOff } from 'lucide-react-native'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { spacing, type } from '../theme/mobile-theme'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import {
  onRoutesChanged,
  routeSettings,
  saveRoutes,
  type RouteSettings
} from '../transport/connection/route-settings'
import { networkSummary, type NetworkStatus } from './home-network'

export function routeIcon(status: NetworkStatus) {
  return status === 'direct'
    ? Wifi
    : status === 'relay'
      ? Cloud
      : status === 'p2p'
        ? ArrowLeftRight
        : WifiOff
}
const routes = ['relay', 'p2p', 'direct'] as const
export function RouteControls({
  rows,
  selected,
  labels,
  empty
}: {
  rows: readonly { id: string; status: NetworkStatus; lan: boolean }[]
  selected: string | null
  labels: Record<NetworkStatus, string>
  empty: NetworkStatus
}) {
  const prefs = useSyncExternalStore(onRoutesChanged, routeSettings)
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const status = networkSummary(rows, selected, empty)
  const active = rows.filter((row) => (!selected || selected === row.id) && row.status === status)
  const names = {
    direct: t('apimes.network.lan', 'Local network'),
    relay: t('apimes.network.internet', 'Internet'),
    p2p: labels.p2p
  }
  const lan = status === 'direct' && active.length > 0 && active.every((row) => row.lan)
  const selectedRoute = lan ? 'direct' : status === 'direct' ? null : status
  const warning = t(
    'apimes.network.consent',
    'Allow P2P connections and tests? Public STUN servers and the paired computer can see your public IP address.'
  )
  const allow = t('apimes.network.allow', 'Allow P2P')
  const save = (value: RouteSettings) => {
    void saveRoutes(value).catch(() =>
      Alert.alert(t('apimes.network.saveFailed', 'Could not save. Try again.'))
    )
  }
  if (!prefs) {
    return null
  }
  return (
    <>
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        {(['direct', 'relay', 'p2p'] as const).map((route) => {
          const Icon = routeIcon(route)
          const color = selectedRoute === route ? colors.accentBlue : colors.textMuted
          return (
            <View
              key={route}
              accessibilityState={{ selected: selectedRoute === route }}
              style={{ flex: 1, alignItems: 'center', gap: spacing.xs }}
            >
              <Icon color={color} />
              <Text style={[type.footnote, { color }]}>{names[route]}</Text>
            </View>
          )
        })}
      </View>
      {!selectedRoute || !['relay', 'direct', 'p2p'].includes(selectedRoute) ? (
        <Text style={[type.body, { color: colors.textPrimary }]}>{labels[status]}</Text>
      ) : null}
      {routes.map((route) => (
        <View key={route} style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
          <Text style={[type.body, { color: colors.textPrimary, flex: 1 }]}>{labels[route]}</Text>
          <Switch
            accessibilityLabel={labels[route]}
            value={prefs[route]}
            onValueChange={(value) => save({ ...prefs, [route]: value })}
          />
        </View>
      ))}
      {prefs.p2p && !prefs.consent ? (
        <View style={{ gap: spacing.sm }}>
          <Text style={[type.footnote, { color: colors.textSecondary }]}>{warning}</Text>
          <Text
            accessibilityRole="button"
            style={[type.body, { color: colors.accentBlue }]}
            onPress={() => save({ ...prefs, consent: true })}
          >
            {allow}
          </Text>
        </View>
      ) : null}
      {prefs.p2p && !prefs.direct && !prefs.relay && status !== 'p2p' ? (
        <Text style={[type.footnote, { color: colors.textSecondary }]}>
          {t(
            'apimes.network.signal',
            'Enable Premium Relay or Direct to establish a P2P connection.'
          )}
        </Text>
      ) : null}
      <Text style={[type.footnote, { color: colors.textSecondary }]}>
        {t(
          'apimes.network.note',
          'P2P tests use about 12 MiB of data and do not switch your connection.'
        )}
      </Text>
    </>
  )
}
