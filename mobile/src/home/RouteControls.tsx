import { useSyncExternalStore } from 'react'
import { Alert, Pressable, Text, View } from 'react-native'
import { ROUTE_ICONS, routeStatusLabel } from '../components/host-connection/RouteBadge'
import { MobileSwitch } from '../components/controls/MobileSwitch'
import { LIST_LEADING_INSET, ListGroup, ListRow } from '../components/list/ListGroup'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { spacing, type } from '../theme/mobile-theme'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import {
  onRoutesChanged,
  routeSettings,
  saveRoutes,
  type RouteSettings
} from '../transport/connection/route-settings'

// The order the sheet lists them in: nearest first.
const ROUTES = [
  { key: 'direct', status: 'direct' },
  { key: 'p2p', status: 'p2p' },
  { key: 'relay', status: 'relay' }
] as const

/** The routes this phone may use; five taps on P2P reveal its test. */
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
      <ListGroup separatorInset={LIST_LEADING_INSET}>
        {ROUTES.map((route) => {
          const Icon = ROUTE_ICONS[route.status]
          const label = routeStatusLabel(route.status, t)
          const icon = <Icon size={20} color={colors.textPrimary} />
          return (
            <ListRow
              key={route.key}
              title={label}
              wrapTitle
              emphasis="content"
              leading={
                route.key === 'p2p' ? (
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
                )
              }
              accessory={
                <MobileSwitch
                  accessibilityLabel={label}
                  value={prefs[route.key]}
                  onValueChange={(value) => save({ ...prefs, [route.key]: value })}
                />
              }
            />
          )
        })}
      </ListGroup>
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
