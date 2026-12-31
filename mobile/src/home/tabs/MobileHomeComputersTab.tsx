import { Animated as ScrollAnimated, View } from 'react-native'
import { ComputerToConnectRow } from '../../account/screens/AccountComputers'
import { Ellipsis, Folder, Plus, Wifi } from '../../components/icons/app-icons'
import { TransientToast } from '../../components/feedback/TransientToast'
import { ListRow } from '../../components/list/ListRow'
import { NavBarButton } from '../../components/nav-bar/NavBarButton'
import type { HostCatalogEntry } from '../../host-catalog/host-profile'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useResponsiveLayout } from '../../layout/responsive-layout'
import { totalHomeStats } from '../../stats/home-stats-total'
import { spacing } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { homeListStylesSheet } from '../home-list-styles'
import { MobileHomeEmptyState } from '../MobileHomeEmptyState'
import { MobileHomeHostRow } from '../MobileHomeHostList'
import { useOpenHomeNetwork } from '../MobileHomeNetwork'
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

/** Computers: every paired computer with its own usage; scoped to one, that computer in full. */
export function MobileHomeComputersTab(props: {
  data: MobileHomeData
  active: boolean
  bottomInset: number
  onOpenHost: (host: HostCatalogEntry) => void
  onOpenHostActions: (host: HostCatalogEntry) => void
  onPairDesktop: () => void
  onPastePairingCode: (code: string) => void
  onOpenAccounts: (hostId: string) => void
  onOpenWorkspaces: () => void
}) {
  const { data } = props
  const t = useMobileTranslation()
  const styles = useThemedStyles(stylesSheet)
  const { isWideLayout, contentMaxWidth } = useResponsiveLayout()
  const chrome = useHomeComputerChrome()
  const tabTitle = useMobileHomeTabTitle()
  const scopedId = chrome?.scope.hostId ?? null
  const entry = scopedId
    ? (data.sortedHostCatalog.find((host) => host.id === scopedId) ?? null)
    : null
  const host = scopedId
    ? (data.sortedHosts.find((profile) => profile.id === scopedId) ?? null)
    : null
  const connected = host != null && data.hostStates[host.id] === 'connected'
  const snapshot = host ? (data.accountsByHost[host.id] ?? null) : null
  const usage = useComputerUsage({ host, connected, snapshot })
  const header = (
    <MobileHomeTabHeader
      tabTitle={tabTitle}
      trailing={
        host ? (
          <ComputerUsageRefreshButton
            refreshing={usage.refreshing}
            disabled={!usage.canRefresh}
            onRefresh={() => void usage.refresh()}
          />
        ) : (
          <NavBarButton
            icon={Plus}
            accessibilityLabel={t('home.computers.pairComputer', 'Pair a computer')}
            onPress={props.onPairDesktop}
          />
        )
      }
    />
  )
  if (data.hostCatalogLoaded && data.hostCatalog.length === 0) {
    return (
      <>
        {header}
        <MobileHomeEmptyState
          contentMaxWidth={contentMaxWidth}
          isWideLayout={isWideLayout}
          hostsRead={data.hostCatalogAuthoritative}
          onScanCode={props.onPairDesktop}
          onPasteCode={props.onPastePairingCode}
        />
      </>
    )
  }
  return (
    <View style={styles.screen}>
      {header}
      <ScrollAnimated.ScrollView
        {...tabTitle.scrollProps}
        contentContainerStyle={[
          { paddingBottom: spacing.xl + props.bottomInset },
          isWideLayout && { maxWidth: contentMaxWidth, width: '100%', alignSelf: 'center' }
        ]}
      >
        <MobileHomeTabTitle />
        <View style={styles.content}>
          {entry ? (
            <ScopedComputer
              data={data}
              entry={entry}
              active={props.active}
              usage={usage}
              onOpenHost={props.onOpenHost}
              onOpenHostActions={props.onOpenHostActions}
              onOpenAccounts={props.onOpenAccounts}
              onOpenWorkspaces={props.onOpenWorkspaces}
            />
          ) : (
            <ComputerCards
              data={data}
              active={props.active}
              onPick={(picked) => chrome?.scope.pick(picked.id)}
              onOpenHostActions={props.onOpenHostActions}
              onPairDesktop={props.onPairDesktop}
              onOpenWorkspaces={props.onOpenWorkspaces}
            />
          )}
        </View>
      </ScrollAnimated.ScrollView>
      <TransientToast message={usage.toast} bottomInset={props.bottomInset} />
    </View>
  )
}

function rowProps(data: MobileHomeData) {
  return {
    autoConnectHostIds: data.autoConnectHostIds,
    hostAttempts: data.hostAttempts,
    hostLastConnected: data.hostLastConnected,
    hostConnections: data.hostConnections,
    hostStates: data.hostStates,
    worktreeInfo: data.worktreeInfo
  }
}

/** Every computer as a card: its row, then its own usage; a tap scopes Home to it. */
function ComputerCards(props: {
  data: MobileHomeData
  active: boolean
  onPick: (host: HostCatalogEntry) => void
  onOpenHostActions: (host: HostCatalogEntry) => void
  onPairDesktop: () => void
  onOpenWorkspaces: () => void
}) {
  const { data } = props
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const list = useThemedStyles(homeListStylesSheet)
  const styles = useThemedStyles(stylesSheet)
  const chrome = useHomeComputerChrome()
  return (
    <>
      {data.sortedHostCatalog.map((entry, index) => {
        const profile = data.sortedHosts.find((host) => host.id === entry.id) ?? null
        return (
          <View key={entry.id} style={[list.group, index === 0 ? null : styles.cardGap]}>
            <MobileHomeHostRow
              item={entry}
              {...rowProps(data)}
              needsYou={data.needsYouByHost[entry.id] ?? 0}
              onOpen={props.onPick}
              onOpenActions={props.onOpenHostActions}
            />
            {profile ? (
              <ComputerUsageSummary
                host={profile}
                connected={data.hostStates[entry.id] === 'connected'}
                snapshot={data.accountsByHost[entry.id] ?? null}
                active={props.active}
              />
            ) : null}
          </View>
        )
      })}
      {chrome?.toConnect.map((computer) => (
        <View key={computer.computerId} style={[list.group, styles.cardGap]}>
          <ComputerToConnectRow computer={computer} onConnect={chrome.onConnect} />
        </View>
      ))}
      <View style={[list.group, styles.cardGap]}>
        <WorkspacesRow onPress={props.onOpenWorkspaces} />
        <View style={list.separator} />
        <ListRow
          title={t('home.computers.pairComputer', 'Pair a computer')}
          accent
          leading={<Plus size={18} color={colors.accentBlue} />}
          onPress={props.onPairDesktop}
        />
      </View>
    </>
  )
}

function WorkspacesRow(props: { onPress: () => void }) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  return (
    <ListRow
      title={t('homeSessions.segments.workspaces', 'Workspaces')}
      leading={<Folder size={18} color={colors.textSecondary} />}
      navigates
      onPress={props.onPress}
    />
  )
}

/** The computer Home is scoped to: its row opens its workspaces, then its usage and its stats. */
function ScopedComputer(props: {
  data: MobileHomeData
  entry: HostCatalogEntry
  active: boolean
  usage: ReturnType<typeof useComputerUsage>
  onOpenHost: (host: HostCatalogEntry) => void
  onOpenHostActions: (host: HostCatalogEntry) => void
  onOpenAccounts: (hostId: string) => void
  onOpenWorkspaces: () => void
}) {
  const { data, entry } = props
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const list = useThemedStyles(homeListStylesSheet)
  const openNetwork = useOpenHomeNetwork()
  const host = data.sortedHosts.find((profile) => profile.id === entry.id) ?? null
  const stats = totalHomeStats(data.statsByHost, [entry.id])
  return (
    <>
      <View style={list.group}>
        <MobileHomeHostRow
          item={entry}
          {...rowProps(data)}
          needsYou={data.needsYouByHost[entry.id] ?? 0}
          onOpen={props.onOpenHost}
          onOpenActions={props.onOpenHostActions}
        />
        <View style={list.separator} />
        {openNetwork ? (
          <>
            <ListRow
              title={t('apimes.network.routesTitle', 'Connection routes')}
              leading={<Wifi size={18} color={colors.textSecondary} />}
              navigates
              onPress={() => openNetwork(entry.id)}
            />
            <View style={list.separator} />
          </>
        ) : null}
        <WorkspacesRow onPress={props.onOpenWorkspaces} />
        <View style={list.separator} />
        <ListRow
          title={t('home.computers.actions', 'Computer actions')}
          leading={<Ellipsis size={18} color={colors.textSecondary} />}
          onPress={() => props.onOpenHostActions(entry)}
        />
      </View>
      {host ? (
        <HostUsage
          active={props.active}
          host={host}
          connected={data.hostStates[host.id] === 'connected'}
          snapshot={data.accountsByHost[host.id] ?? null}
          apimesCards={props.usage.apimesCards}
          first={false}
          onOpenAccounts={props.onOpenAccounts}
          unifiedSeat={props.usage.unifiedSeat}
        />
      ) : null}
      {stats ? <MobileHomeStats stats={stats} first={false} /> : null}
    </>
  )
}

const stylesSheet = themedStyleSheet(() => ({
  screen: { flex: 1 },
  content: { paddingHorizontal: spacing.lg },
  cardGap: { marginTop: spacing.md }
}))
