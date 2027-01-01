import { Animated as ScrollAnimated, View } from 'react-native'
import type { AccountsSnapshot } from '../../accounts/accounts-snapshot'
import { MobileStateView } from '../../components/feedback/MobileStateView'
import { TransientToast } from '../../components/feedback/TransientToast'
import { Gauge } from '../../components/icons/app-icons'
import { ListRow } from '../../components/list/ListRow'
import type { HostProfile } from '../../host-catalog/host-profile'
import { useHostDisplay } from '../../host-descriptors/use-host-display'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useResponsiveLayout } from '../../layout/responsive-layout'
import { totalHomeStats } from '../../stats/home-stats-total'
import { spacing } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { homeListStylesSheet } from '../home-list-styles'
import { MobileHomeStats } from '../MobileHomeStats'
import { useHomeComputerChrome } from '../scope/HomeComputerChrome'
import type { MobileHomeData } from '../use-mobile-home-data'
import {
  ComputerUsageRefreshButton,
  ComputerUsageSummary,
  HostUsage,
  useComputerUsage
} from './MobileHomeComputerUsage'
import {
  MobileHomeTabHeader,
  MobileHomeTabTitle,
  useMobileHomeTabTitle
} from './MobileHomeTabHeader'

/** Usage: the totals, then one computer's plans in full, or every computer's nearest windows. */
export function MobileHomeUsageTab(props: {
  data: MobileHomeData
  active: boolean
  bottomInset: number
  onOpenAccounts: (hostId: string) => void
}) {
  const { data } = props
  const t = useMobileTranslation()
  const styles = useThemedStyles(stylesSheet)
  const { isWideLayout, contentMaxWidth } = useResponsiveLayout()
  const scope = useHomeComputerChrome()?.scope
  const tabTitle = useMobileHomeTabTitle()
  const hosts = scope?.hostId
    ? data.sortedHosts.filter((host) => host.id === scope.hostId)
    : data.sortedHosts
  const single = hosts.length === 1 ? (hosts[0] ?? null) : null
  const connected = single !== null && data.hostStates[single.id] === 'connected'
  const snapshot = single ? (data.accountsByHost[single.id] ?? null) : null
  const usage = useComputerUsage({ host: single, connected, snapshot })
  const stats = totalHomeStats(
    data.statsByHost,
    hosts.map((host) => host.id)
  )
  return (
    <View style={styles.screen}>
      <MobileHomeTabHeader
        title={t('home.tabs.usage', 'Usage')}
        tabTitle={tabTitle}
        trailing={
          single ? (
            <ComputerUsageRefreshButton
              refreshing={usage.refreshing}
              disabled={!usage.canRefresh}
              onRefresh={() => void usage.refresh()}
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
        <MobileHomeTabTitle />
        <View style={styles.content}>
          {stats ? <MobileHomeStats stats={stats} first /> : null}
          {!data.hostCatalogLoaded ? (
            <MobileStateView
              loading
              title={t('accounts.screen.loadingAccounts', 'Loading accounts…')}
            />
          ) : single ? (
            <HostUsage
              active={props.active}
              host={single}
              connected={connected}
              snapshot={snapshot}
              apimesCards={usage.apimesCards}
              first={!stats}
              onOpenAccounts={props.onOpenAccounts}
              unifiedSeat={usage.unifiedSeat}
            />
          ) : hosts.length === 0 ? (
            <MobileStateView
              icon={Gauge}
              title={t('home.usage.emptyTitle', 'No usage yet')}
              message={t('home.usage.pairComputer', 'Add a computer to see agent account usage.')}
            />
          ) : (
            hosts.map((host) => (
              <ComputerUsageCard
                key={host.id}
                host={host}
                connected={data.hostStates[host.id] === 'connected'}
                snapshot={data.accountsByHost[host.id] ?? null}
                active={props.active}
                onPick={() => scope?.pick(host.id)}
              />
            ))
          )}
        </View>
      </ScrollAnimated.ScrollView>
      <TransientToast message={usage.toast} bottomInset={props.bottomInset} />
    </View>
  )
}

/** One of several computers: its name, which scopes Home to it, then its nearest windows. */
function ComputerUsageCard(props: {
  host: HostProfile
  connected: boolean
  snapshot: AccountsSnapshot | null
  active: boolean
  onPick: () => void
}) {
  const t = useMobileTranslation()
  const list = useThemedStyles(homeListStylesSheet)
  const styles = useThemedStyles(stylesSheet)
  return (
    <View style={[list.group, styles.cardGap]}>
      <ListRow
        title={useHostDisplay(props.host).title}
        emphasis="content"
        subtitle={props.connected ? undefined : t('apimes.hostEdit.notConnected', 'Not connected')}
        navigates
        onPress={props.onPick}
      />
      <ComputerUsageSummary
        host={props.host}
        connected={props.connected}
        snapshot={props.snapshot}
        active={props.active}
        onShowAll={props.onPick}
      />
    </View>
  )
}

const stylesSheet = themedStyleSheet(() => ({
  screen: { flex: 1 },
  content: { paddingHorizontal: spacing.lg },
  cardGap: { marginTop: spacing.md }
}))
