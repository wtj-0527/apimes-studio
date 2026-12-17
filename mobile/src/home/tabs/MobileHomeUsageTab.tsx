import { Gauge, RefreshCw } from 'lucide-react-native'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Animated as ScrollAnimated, View } from 'react-native'
import Animated, { FadeIn } from 'react-native-reanimated'
import { hasRenderableUsage } from '../../accounts/usage/usage-selectors'
import type { AccountsSnapshot } from '../../accounts/accounts-snapshot'
import { LoadingSpinner } from '../../components/feedback/LoadingSpinner'
import { TransientToast, useTransientToast } from '../../components/feedback/TransientToast'
import { MobileStateView } from '../../components/feedback/MobileStateView'
import { MOTION_ROLES } from '../../components/motion/motion-roles'
import { NavBarButton } from '../../components/nav-bar/NavBarButton'
import { hostPickerOptions } from '../../host-catalog/selection/use-connected-host-picker'
import { useNow } from '../../hooks/use-now'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useResponsiveLayout } from '../../layout/responsive-layout'
import { useReduceMotion } from '../../platform/accessibility/use-reduced-motion'
import type { HomeStatsSummary } from '../../stats/home-stats-total'
import { spacing } from '../../theme/mobile-theme'
import { useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { useHostClient } from '../../transport/connection/host-client-hooks'
import type { ConnectionState } from '../../transport/connection/connection-state'
import type { HostCatalogEntry, HostProfile } from '../../host-catalog/host-profile'
import { useHostDisplay } from '../../host-descriptors/use-host-display'
import { homeListStylesSheet } from '../home-list-styles'
import { MobileHomeSectionHeading } from '../MobileHomeSectionHeading'
import { MobileHomeStats } from '../MobileHomeStats'
import { selectHomeUsageSections, type HomeUsageCard } from './home-usage-cards'
import { useHomeTabComputer } from './MobileHomeTabComputer'
import { useHomeTabHost } from './home-tab-host'
import { apimesUsageCards, apimesUsageEmptyMessage, useHostApimesUsage } from './apimes-usage-cards'
import {
  MobileHomeTabHeader,
  MobileHomeTabTitle,
  useMobileHomeTabTitle
} from './MobileHomeTabHeader'
import { mobileHomeUsageStylesSheet } from './mobile-home-usage-styles'
import { formatUpdatedLabel, UsageCard } from './MobileHomeUsageCard'
import {
  useApimesUnifiedSeatSwitch,
  type ApimesUnifiedSeatSwitch as SeatSwitch
} from './use-apimes-unified-seat-switch'
import { getProviderDisplayName } from '../../../../src/shared/agent-usage/display/usage-provider-windows'

/** Usage: agent account quota on one desktop, after the totals across all of them. */
export function MobileHomeUsageTab(props: {
  active?: boolean
  hosts: readonly HostProfile[]
  connectedHosts: readonly HostProfile[]
  hostCatalog: readonly HostCatalogEntry[]
  hostCatalogLoaded: boolean
  hostCatalogAuthoritative: boolean
  hostStates: Record<string, ConnectionState>
  accountsByHost: Record<string, AccountsSnapshot>
  stats: HomeStatsSummary | null
  bottomInset: number
  onOpenAccounts: (hostId: string) => void
}) {
  const styles = useThemedStyles(mobileHomeUsageStylesSheet)
  const t = useMobileTranslation()
  const { isWideLayout, contentMaxWidth } = useResponsiveLayout()
  const { host, loading, pick } = useHomeTabHost('usage', {
    hosts: props.hosts,
    preferred: props.connectedHosts,
    catalog: props.hostCatalog,
    catalogLoaded: props.hostCatalogLoaded,
    catalogAuthoritative: props.hostCatalogAuthoritative
  })
  const { client } = useHostClient(host?.id)
  const connected = host != null && props.hostStates[host.id] === 'connected'
  const [refreshingHostId, setRefreshingHostId] = useState<string | null>(null)
  const refreshing = host != null && refreshingHostId === host.id
  const snapshot = host ? (props.accountsByHost[host.id] ?? null) : null
  const [apimesRefresh, setApimesRefresh] = useState(0)
  const apimes = useHostApimesUsage(client, connected, apimesRefresh)
  const { message: toast, showToast } = useTransientToast()
  const rereadApimes = useCallback(() => setApimesRefresh((value) => value + 1), [])
  const unifiedSeat = useApimesUnifiedSeatSwitch({
    client,
    readAt: apimes.readAt,
    onSaved: rereadApimes,
    showToast
  })

  // Why: the host pushes the refreshed usage over accounts.subscribe too, so the reply goes unread.
  const refresh = useCallback(async () => {
    if (!client || !host || refreshing) {
      return
    }
    setRefreshingHostId(host.id)
    setApimesRefresh((value) => value + 1)
    try {
      const displayedAccounts = snapshot
        ? (['claude', 'codex'] as const).filter((provider) =>
            hasRenderableUsage(snapshot, provider)
          )
        : []
      await client.sendRequest('accounts.list', { refreshUsage: true, displayedAccounts })
    } catch {
      // A failed refresh leaves the streamed usage on screen.
    } finally {
      setRefreshingHostId((current) => (current === host.id ? null : current))
    }
  }, [client, host, refreshing, snapshot])

  const tabTitle = useMobileHomeTabTitle()
  const title = t('home.tabs.usage', 'Usage')
  const hostTitle = useHostDisplay(host).title
  const computerOptions = useMemo(() => hostPickerOptions(t, [...props.hosts]), [props.hosts, t])
  const { computer, picker } = useHomeTabComputer({
    label: hostTitle,
    state: host ? (props.hostStates[host.id] ?? 'disconnected') : null,
    pickerTitle: t('home.usage.showUsageFor', 'Show usage for'),
    options: computerOptions,
    selected: host?.id ?? '',
    onPick: pick,
    chooseLabel: t('home.tabs.chooseComputer', '{{desktop}}, choose another computer', {
      desktop: hostTitle
    })
  })
  // A wait shorter than the spinner delay shows nothing, so a quick refresh never flashes.
  const showSpinner = useShownAfter(refreshing, MOTION_ROLES.contentSwap.spinnerDelayMs)

  return (
    <View style={styles.screen}>
      <MobileHomeTabHeader
        hostId={host?.id}
        title={title}
        tabTitle={tabTitle}
        computer={host ? computer : null}
        trailing={
          host ? (
            <NavBarButton
              icon={showSpinner ? RefreshSpinner : RefreshCw}
              busy={refreshing}
              disabled={!connected || !client}
              accessibilityLabel={t('home.usage.refresh', 'Refresh usage')}
              onPress={() => void refresh()}
            />
          ) : undefined
        }
      />
      <ScrollAnimated.ScrollView
        {...tabTitle.scrollProps}
        contentContainerStyle={[
          { paddingBottom: spacing.xl + props.bottomInset },
          isWideLayout && { maxWidth: contentMaxWidth, width: '100%', alignSelf: 'center' }
        ]}
      >
        <MobileHomeTabTitle title={title} tabTitle={tabTitle} computer={host ? computer : null} />
        <View style={styles.content}>
          {props.stats ? <MobileHomeStats stats={props.stats} first /> : null}
          {loading ? (
            <MobileStateView
              loading
              title={t('accounts.screen.loadingAccounts', 'Loading accounts…')}
            />
          ) : host ? (
            <HostUsage
              active={props.active !== false}
              host={host}
              connected={connected}
              snapshot={snapshot}
              apimesCards={apimes.usage ? apimesUsageCards(apimes.usage, apimes.readAt) : []}
              first={!props.stats}
              onOpenAccounts={props.onOpenAccounts}
              unifiedSeat={unifiedSeat}
            />
          ) : (
            <UsageEmpty
              message={t('home.usage.pairComputer', 'Pair a computer to see agent account usage.')}
            />
          )}
        </View>
      </ScrollAnimated.ScrollView>
      {picker}
      <TransientToast message={toast} bottomInset={props.bottomInset} />
    </View>
  )
}

function RefreshSpinner({ size, color }: { size?: number; color?: string }) {
  const colors = useMobileColors()
  return <LoadingSpinner size={size ?? 18} color={color ?? colors.textPrimary} />
}

/** `active`, once it has stayed true for `delayMs`. */
function useShownAfter(active: boolean, delayMs: number): boolean {
  const [shown, setShown] = useState(false)
  useEffect(() => {
    if (!active) {
      setShown(false)
      return undefined
    }
    const timer = setTimeout(() => setShown(true), delayMs)
    return () => clearTimeout(timer)
  }, [active, delayMs])
  return active && shown
}

function HostUsage(props: {
  active: boolean
  host: HostProfile
  connected: boolean
  snapshot: AccountsSnapshot | null
  /** APIMes: the desktop's APIMes Token Plan seats, shown first. */
  apimesCards: HomeUsageCard[]
  first: boolean
  onOpenAccounts: (hostId: string) => void
  unifiedSeat: SeatSwitch
}) {
  const t = useMobileTranslation()
  const homeListStyles = useThemedStyles(homeListStylesSheet)
  const reducedMotion = useReduceMotion()
  const desktop = useHostDisplay(props.host).title
  // Why: the reset countdowns and "Updated" note only flip on minute boundaries; pause while hidden.
  const now = useNow(60_000, props.connected && props.active)
  // The tab's first desktop appears in place; only a switch to another one fades in.
  const [initialHostId] = useState(props.host.id)

  if (!props.connected) {
    return (
      <UsageEmpty
        message={t('home.usage.connectDesktop', 'Connect {{desktop}} to see agent account usage.', {
          desktop
        })}
      />
    )
  }
  if (!props.snapshot && props.apimesCards.length === 0) {
    return (
      <MobileStateView loading title={t('accounts.screen.loadingAccounts', 'Loading accounts…')} />
    )
  }
  const sections = props.snapshot ? selectHomeUsageSections(props.snapshot) : []
  if (sections.length === 0 && props.apimesCards.length === 0) {
    return <UsageEmpty message={apimesUsageEmptyMessage(t)} />
  }
  return (
    <Animated.View
      key={props.host.id}
      entering={reducedMotion || props.host.id === initialHostId ? undefined : FadeIn.duration(180)}
    >
      {props.apimesCards.length > 0 ? (
        <View key="apimes">
          <MobileHomeSectionHeading
            title={t('apimes.accounts.apimesTitle', 'APIMes')}
            first={props.first}
            aside={formatUpdatedLabel(props.apimesCards[0]?.updatedAt ?? null, now, t)}
          />
          <View style={homeListStyles.group}>
            {props.apimesCards.map((card, cardIndex) => (
              <UsageCard
                key={card.key}
                card={card}
                separated={cardIndex > 0}
                now={now}
                reducedMotion={reducedMotion}
                onPress={() => props.onOpenAccounts(props.host.id)}
                unifiedSeat={props.unifiedSeat}
              />
            ))}
          </View>
        </View>
      ) : null}
      {sections.map((section, index) => (
        <View key={section.id}>
          <MobileHomeSectionHeading
            title={
              section.id === 'other'
                ? sections.length === 1
                  ? t('home.tabs.agents', 'Agents')
                  : t('accounts.screen.otherAgents', 'Other agents')
                : getProviderDisplayName(section.id)
            }
            first={props.first && index === 0 && props.apimesCards.length === 0}
            aside={formatUpdatedLabel(section.updatedAt, now, t)}
          />
          <View style={homeListStyles.group}>
            {section.cards.map((card, cardIndex) => (
              <UsageCard
                key={card.key}
                card={card}
                separated={cardIndex > 0}
                now={now}
                reducedMotion={reducedMotion}
                onPress={() => props.onOpenAccounts(props.host.id)}
              />
            ))}
          </View>
        </View>
      ))}
    </Animated.View>
  )
}

function UsageEmpty(props: { message: string }) {
  const t = useMobileTranslation()
  return (
    <MobileStateView
      icon={Gauge}
      title={t('home.usage.emptyTitle', 'No usage yet')}
      message={props.message}
    />
  )
}
