import { NavBarButton } from '../../components/nav-bar/NavBarButton'
import { createContext, memo, useContext, useMemo, useState, type ReactNode } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import { ROUTE_ICONS, routeStatusLabel } from '../../components/host-connection/RouteBadge'
import { StatusDot } from '../../components/feedback/StatusDot'
import type { HostCatalogEntry } from '../../host-catalog/host-profile'
import { useHostDisplay } from '../../host-descriptors/use-host-display'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { triggerSelection } from '../../platform/haptics/haptics'
import { layout, pressedStyle, radii, spacing, type } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import type { ConnectionState } from '../../transport/connection/connection-state'
import type { NetworkStatus } from '../../transport/connection/connection-route-status'
import type { ListedComputer } from '../../../../src/shared/connector-computer-contract'
import { homeFleetSummary } from '../home-host-connection-projection'
import { networkSummary } from '../home-network'
import { useOpenHomeNetwork } from '../MobileHomeNetwork'
import type { HomeComputerScope } from './home-computer-scope'

export type HomeComputerChromeValue = {
  /** Every paired computer, in Home's order. */
  hosts: readonly HostCatalogEntry[]
  /** Each computer's dot, the same severity as its row (homeHostDotState). */
  dotStates: Readonly<Record<string, ConnectionState>>
  routes: Readonly<Record<string, NetworkStatus>>
  needsYouByHost: Readonly<Record<string, number>>
  scope: HomeComputerScope
  onHostActions: (host: HostCatalogEntry) => void
  /** The account's computers this phone hasn't connected to; only a tap asks one. */
  toConnect: readonly ListedComputer[]
  onConnect: (computer: ListedComputer) => void
}

const HomeComputerChromeContext = createContext<HomeComputerChromeValue | null>(null)
export const HomeComputerChromeProvider = HomeComputerChromeContext

export function useHomeComputerChrome(): HomeComputerChromeValue | null {
  return useContext(HomeComputerChromeContext)
}

/** The computer every Home tab is scoped to, or null for all of them. */
export function useHomeScopeHostId(): string | null {
  return useContext(HomeComputerChromeContext)?.scope.hostId ?? null
}

/** Rows from every computer, narrowed to the one Home is scoped to. */
export function useScopedRows<T extends { pairedHostId: string }>(
  rows: readonly T[],
  scopedRows: readonly T[] = rows
): readonly T[] {
  const hostId = useHomeScopeHostId()
  return useMemo(
    () => (hostId ? scopedRows.filter((row) => row.pairedHostId === hostId) : rows),
    [rows, scopedRows, hostId]
  )
}

/** The bar's leading line: how many computers, how many online. */
export function HomeFleetSummary() {
  const chrome = useHomeComputerChrome()
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  const [available, setAvailable] = useState(0)
  const [required, setRequired] = useState(0)
  if (!chrome) {
    return null
  }
  const { dot, online, count } = homeFleetSummary(
    chrome.hosts.map((host) => chrome.dotStates[host.id] ?? 'disconnected'),
    chrome.toConnect
  )
  if (count === 0) {
    return null
  }
  const text =
    dot === 'connecting'
      ? t('connection.connectionHealth.connecting', 'Connecting…')
      : t('home.fleet.summary', '{{online}} of {{count}} computers online', {
          count,
          online
        })
  const compact = dot !== 'connecting' && available > 0 && required >= available
  return (
    <View style={styles.summary} accessible accessibilityLabel={text}>
      <StatusDot state={dot} />
      <View
        style={styles.summarySlot}
        onLayout={(event) => setAvailable(event.nativeEvent.layout.width)}
      >
        {/* Measure the full label independently of the visible one, including fractional overflow. */}
        <View style={styles.measure} aria-hidden pointerEvents="none">
          <Text
            style={styles.summaryText}
            onLayout={(event) => setRequired(event.nativeEvent.layout.width)}
          >
            {text}
          </Text>
        </View>
        <Text style={styles.summaryText} numberOfLines={1}>
          {compact ? `${t('account.computers.online', 'Online')} ${online}/${count}` : text}
        </Text>
      </View>
    </View>
  )
}

/** Opens the routes sheet for the computer in scope, or for all of them. */
export function HomeRouteButton() {
  const chrome = useHomeComputerChrome()
  const openNetwork = useOpenHomeNetwork()
  const t = useMobileTranslation()
  if (!chrome || !openNetwork || chrome.hosts.length === 0) {
    return null
  }
  const scoped = chrome.scope.hostId
  const status = networkSummary(
    chrome.hosts.map((host) => ({ id: host.id, status: chrome.routes[host.id] ?? 'unknown' })),
    scoped,
    'unknown'
  )
  return (
    <NavBarButton
      icon={ROUTE_ICONS[status]}
      accessibilityLabel={[
        t('apimes.network.routesTitle', 'Connection routes'),
        routeStatusLabel(status, t)
      ].join(', ')}
      onPress={() => openNetwork(scoped)}
    />
  )
}

/** All computers, then one chip per computer: tap to scope every tab to it, hold for its actions. */
export const HomeComputerStrip = memo(function HomeComputerStrip() {
  const chrome = useHomeComputerChrome()
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  // One computer has nothing to choose between.
  if (!chrome || chrome.hosts.length < 2) {
    return null
  }
  const { scope } = chrome
  const all = scope.hostId === null
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.strip}
      accessibilityRole="tablist"
    >
      <Chip
        selected={all}
        accessibilityLabel={t('home.fleet.showAll', 'All computers')}
        onPress={() => scope.pick(null)}
      >
        <Text style={[styles.chipText, all && styles.chipTextSelected]}>
          {t('home.fleet.all', 'All')}
        </Text>
        <Text style={[styles.chipCount, all && styles.chipTextSelected]}>
          {chrome.hosts.length + chrome.toConnect.length}
        </Text>
      </Chip>
      {chrome.hosts.map((host) => (
        <ComputerChip
          key={host.id}
          host={host}
          selected={scope.hostId === host.id}
          state={chrome.dotStates[host.id] ?? 'disconnected'}
          route={chrome.routes[host.id] ?? 'unknown'}
          needsYou={chrome.needsYouByHost[host.id] ?? 0}
          onPick={() => scope.pick(host.id)}
          onActions={() => chrome.onHostActions(host)}
        />
      ))}
    </ScrollView>
  )
})

function ComputerChip(props: {
  host: HostCatalogEntry
  selected: boolean
  state: ConnectionState
  route: NetworkStatus
  needsYou: number
  onPick: () => void
  onActions: () => void
}) {
  const styles = useThemedStyles(stylesSheet)
  const colors = useMobileColors()
  const t = useMobileTranslation()
  const title = useHostDisplay(props.host).title
  const connected = props.state === 'connected'
  const RouteIcon = ROUTE_ICONS[props.route]
  return (
    <Chip
      selected={props.selected}
      dimmed={!connected}
      accessibilityLabel={[
        title,
        connected
          ? null
          : routeStatusLabel(props.state === 'connecting' ? 'connecting' : 'offline', t),
        props.needsYou > 0
          ? t('components.hostCard.needsYou_other', '{{count}} need you', {
              count: props.needsYou
            })
          : null
      ]
        .filter(Boolean)
        .join(', ')}
      onPress={props.onPick}
      onLongPress={props.onActions}
    >
      <StatusDot state={props.state} />
      <Text style={[styles.chipText, props.selected && styles.chipTextSelected]} numberOfLines={1}>
        {title}
      </Text>
      {connected ? (
        <RouteIcon size={13} color={props.selected ? colors.bgBase : colors.textSecondary} />
      ) : null}
      {props.needsYou > 0 ? (
        <View style={styles.count}>
          <Text style={styles.countText}>{props.needsYou}</Text>
        </View>
      ) : null}
    </Chip>
  )
}

function Chip(props: {
  selected: boolean
  dimmed?: boolean
  accessibilityLabel: string
  onPress: () => void
  onLongPress?: () => void
  children: ReactNode
}) {
  const styles = useThemedStyles(stylesSheet)
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={{ selected: props.selected }}
      onPress={() => {
        triggerSelection()
        props.onPress()
      }}
      onLongPress={props.onLongPress}
      delayLongPress={400}
      style={({ pressed }) => [
        styles.chip,
        props.selected && styles.chipSelected,
        props.dimmed && !props.selected && styles.chipDimmed,
        pressed && pressedStyle
      ]}
    >
      {props.children}
    </Pressable>
  )
}

/** Home's scope line under the bar, at the top of a tab's scroll: the strip with its own spacing. */
export function HomeScopeLine({ children }: { children?: ReactNode }) {
  const styles = useThemedStyles(stylesSheet)
  return (
    <View style={styles.scopeLine}>
      <HomeComputerStrip />
      {children}
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  // Bounded so large text is cut short instead of running under the bar's buttons.
  summary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    width: '100%',
    paddingRight: spacing.xs
  },
  summarySlot: { flex: 1, minWidth: 0, overflow: 'hidden' },
  measure: {
    position: 'absolute',
    left: 0,
    width: '200%',
    top: 0,
    flexDirection: 'row',
    opacity: 0
  },
  summaryText: { ...type.rowTitle, fontWeight: '600', color: colors.textPrimary, flexShrink: 0 },
  scopeLine: { paddingTop: spacing.xs, paddingBottom: spacing.md },
  strip: { gap: spacing.sm, paddingHorizontal: layout.screenInset },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xsm,
    height: 34,
    maxWidth: 220,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    backgroundColor: colors.sheetGroup,
    borderWidth: 1,
    borderColor: colors.borderSubtle
  },
  chipSelected: { backgroundColor: colors.surfaceBright, borderColor: colors.surfaceBright },
  chipDimmed: { opacity: 0.6 },
  chipText: { ...type.buttonCompact, fontWeight: '500', color: colors.textPrimary, flexShrink: 1 },
  chipTextSelected: { color: colors.bgBase },
  chipCount: { ...type.badge, color: colors.textMuted },
  count: {
    minWidth: 18,
    height: 18,
    paddingHorizontal: 5,
    borderRadius: radii.pill,
    backgroundColor: colors.agentQuestion,
    alignItems: 'center',
    justifyContent: 'center'
  },
  countText: { ...type.badge, color: colors.onAccent }
}))
