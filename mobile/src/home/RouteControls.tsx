import { Fragment, useSyncExternalStore } from 'react'
import { Alert, Pressable, Text, View } from 'react-native'
import { ROUTE_ICONS, routeStatusLabel } from '../components/host-connection/RouteBadge'
import { MobileSwitch } from '../components/controls/MobileSwitch'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { spacing, type } from '../theme/mobile-theme'
import { useThemedStyles } from '../theme/themed-styles'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import {
  onRoutesChanged,
  routeSettings,
  saveRoutes,
  type RouteSettings
} from '../transport/connection/route-settings'
import { homeListStylesSheet } from './home-list-styles'

// The order the sheet lists them in: nearest first.
const ROUTES = [
  { key: 'direct', status: 'direct' },
  { key: 'p2p', status: 'p2p' },
  { key: 'relay', status: 'relay' }
] as const

/** The routes this phone may use, each with what it is for; five taps on P2P reveal its test. */
export function RouteControls({
  expanded,
  onPeerTap
}: {
  expanded: boolean
  onPeerTap: () => void
}) {
  const prefs = useSyncExternalStore(onRoutesChanged, routeSettings)
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const list = useThemedStyles(homeListStylesSheet)
  const hints: Record<(typeof ROUTES)[number]['key'], string> = {
    direct: t('apimes.route.lanHint', 'Same Wi-Fi or Tailscale; the fastest'),
    p2p: t('apimes.route.p2pHint', 'Direct across networks, without the relay'),
    relay: t('apimes.route.relayHint', 'Reaches from any network; the fallback')
  }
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
      <View style={list.group}>
        {ROUTES.map((route, index) => {
          const Icon = ROUTE_ICONS[route.status]
          const label = routeStatusLabel(route.status, t)
          const icon = <Icon size={20} color={colors.textPrimary} />
          return (
            <Fragment key={route.key}>
              {index > 0 ? <View style={list.separator} /> : null}
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: spacing.md,
                  paddingHorizontal: spacing.lg,
                  paddingVertical: spacing.md
                }}
              >
                {route.key === 'p2p' ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={label}
                    accessibilityState={{ expanded }}
                    onPress={onPeerTap}
                    hitSlop={spacing.sm}
                  >
                    {icon}
                  </Pressable>
                ) : (
                  icon
                )}
                <View style={{ flex: 1, minWidth: 0, gap: spacing.xxs }}>
                  <Text style={list.title}>{label}</Text>
                  <Text style={list.subtitle}>{hints[route.key]}</Text>
                </View>
                <MobileSwitch
                  accessibilityLabel={label}
                  value={prefs[route.key]}
                  onValueChange={(value) => save({ ...prefs, [route.key]: value })}
                />
              </View>
            </Fragment>
          )
        })}
      </View>
      {expanded ? (
        <View style={{ gap: spacing.sm, paddingTop: spacing.md }}>
          {prefs.p2p && !prefs.direct && !prefs.relay ? (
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
        </View>
      ) : null}
    </>
  )
}
