import { SectionHeader } from '../../components/list/ListGroup'
import { ComputerMonitor } from './ComputerMonitor'
import type { ReactNode } from 'react'
import { Animated as ScrollAnimated, Pressable, View } from 'react-native'
import { canRemove } from '../../account/computers/account-computers'
import { ComputerToConnectRow } from '../../account/screens/AccountComputers'
import { TransientToast } from '../../components/feedback/TransientToast'
import { Plus } from '../../components/icons/app-icons'
import { ListRow } from '../../components/list/ListRow'
import type { HostCatalogEntry } from '../../host-catalog/host-profile'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useResponsiveLayout } from '../../layout/responsive-layout'
import { spacing } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { homeListStylesSheet } from '../home-list-styles'
import { HomeComputersNoticeLine, useHomeComputersNotice } from '../MobileHomeComputersNotice'
import { MobileHomeEmptyState } from '../MobileHomeEmptyState'
import { MobileHomeHostRow } from '../MobileHomeHostList'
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

/** Computers: every paired computer with its state, usage in short and actions; one alone shows its usage in full. */
export function MobileHomeComputersTab(props: {
  data: MobileHomeData
  active: boolean
  bottomInset: number
  onOpenHost: (host: HostCatalogEntry) => void
  onOpenHostActions: (host: HostCatalogEntry) => void
  onPairDesktop: () => void
  onPastePairingCode: (code: string) => void
  onOpenAccounts: (hostId: string) => void
}) {
  const { data } = props
  const scope = useHomeComputerChrome()?.scope
  // One computer draws no strip to widen the scope again with.
  const scopedId = data.hostCatalog.length > 1 ? (scope?.hostId ?? null) : null
  const entries = scopedId
    ? data.sortedHostCatalog.filter((host) => host.id === scopedId)
    : data.sortedHostCatalog
  const single =
    entries.length === 1
      ? (data.sortedHosts.find((host) => host.id === entries[0]?.id) ?? null)
      : null
  const connected = single !== null && data.hostStates[single.id] === 'connected'
  const snapshot = single ? (data.accountsByHost[single.id] ?? null) : null
  const usage = useComputerUsage({ host: single, connected, snapshot })
  const styles = useThemedStyles(stylesSheet)
  const { isWideLayout, contentMaxWidth } = useResponsiveLayout()
  const tabTitle = useMobileHomeTabTitle()
  const t = useMobileTranslation()
  const header = <MobileHomeTabHeader tabTitle={tabTitle} />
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
          <ComputerCards
            {...props}
            entries={entries}
            scoped={scopedId !== null}
            onPick={(hostId) => scope?.pick(hostId)}
          >
            {single ? (
              <>
                <ComputerMonitor
                  key={single.id}
                  hostId={single.id}
                  connected={connected}
                  active={props.active}
                />
                <SectionHeader
                  title={t('computerMeters.plans', 'Plan usage')}
                  action={
                    <ComputerUsageRefreshButton
                      refreshing={usage.refreshing}
                      disabled={!usage.canRefresh}
                      onRefresh={() => void usage.refresh()}
                    />
                  }
                />
                <HostUsage
                  active={props.active}
                  host={single}
                  connected={connected}
                  snapshot={snapshot}
                  apimesCards={usage.apimesCards}
                  first
                  onOpenAccounts={props.onOpenAccounts}
                  unifiedSeat={usage.unifiedSeat}
                />
              </>
            ) : null}
          </ComputerCards>
        </View>
      </ScrollAnimated.ScrollView>
      <TransientToast message={usage.toast} bottomInset={props.bottomInset} />
    </View>
  )
}

/** A computer's card: a tap opens it, ⋯ holds its actions, and its usage in short sits below.
 *  `children` is the only computer's usage in full, in place of that. */
function ComputerCards(props: {
  data: MobileHomeData
  entries: readonly HostCatalogEntry[]
  scoped: boolean
  active: boolean
  children: ReactNode
  onPick: (hostId: string) => void
  onOpenHost: (host: HostCatalogEntry) => void
  onOpenHostActions: (host: HostCatalogEntry) => void
  onPairDesktop: () => void
}) {
  const { data } = props
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const list = useThemedStyles(homeListStylesSheet)
  const styles = useThemedStyles(stylesSheet)
  const chrome = useHomeComputerChrome()
  const notice = useHomeComputersNotice({
    hosts: data.sortedHostCatalog,
    hostStates: data.hostStates,
    now: data.agentList.now
  })
  return (
    <>
      <HomeComputersNoticeLine notice={notice} />
      {props.entries.map((entry, index) => {
        const profile = data.sortedHosts.find((host) => host.id === entry.id) ?? null
        return (
          <View key={entry.id} style={[list.group, index === 0 ? null : styles.cardGap]}>
            <MobileHomeHostRow
              item={entry}
              autoConnectHostIds={data.autoConnectHostIds}
              hostAttempts={data.hostAttempts}
              hostLastConnected={data.hostLastConnected}
              hostConnections={data.hostConnections}
              hostStates={data.hostStates}
              worktreeInfo={data.worktreeInfo}
              needsYou={data.needsYouByHost[entry.id] ?? 0}
              onOpen={props.onOpenHost}
              onOpenActions={props.onOpenHostActions}
              showsActions={profile !== null || canRemove(entry)}
            />
            {profile && !props.children ? (
              <Pressable
                // The row above is its button; this only lets the rest of the card take the tap.
                accessible={false}
                style={({ pressed }) => pressed && list.rowPressed}
                onPress={() => props.onOpenHost(entry)}
              >
                <ComputerUsageSummary
                  host={profile}
                  connected={data.hostStates[entry.id] === 'connected'}
                  snapshot={data.accountsByHost[entry.id] ?? null}
                  active={props.active}
                  onShowAll={() => props.onPick(entry.id)}
                />
              </Pressable>
            ) : null}
          </View>
        )
      })}
      {props.children}
      {props.scoped
        ? null
        : chrome?.toConnect.map((computer) => (
            <View key={computer.computerId} style={[list.group, styles.cardGap]}>
              <ComputerToConnectRow computer={computer} onConnect={chrome.onConnect} />
            </View>
          ))}
      <View style={[list.group, styles.cardGap]}>
        <ListRow
          title={t('home.replies.addComputer', 'Add computer')}
          accent
          leading={<Plus size={18} color={colors.accentBlue} />}
          onPress={props.onPairDesktop}
        />
      </View>
    </>
  )
}

const stylesSheet = themedStyleSheet(() => ({
  screen: { flex: 1 },
  content: { paddingHorizontal: spacing.lg },
  cardGap: { marginTop: spacing.md }
}))
