import { LayoutGrid, Settings } from '../../components/icons/app-icons'
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Animated as ScrollAnimated, View, type StyleProp, type ViewStyle } from 'react-native'
import { RefreshControl } from '../../components/list/RefreshControl'
import { NavBarButton } from '../../components/nav-bar/NavBarButton'
import { useReduceMotion } from '../../platform/accessibility/use-reduced-motion'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useResponsiveLayout } from '../../layout/responsive-layout'
import { spacing } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { CountBadge } from '../../components/feedback/CountBadge'
import { MobileHomeAppUpdateCard } from '../MobileHomeAppUpdateCard'
import { MobileHomeEmptyState } from '../MobileHomeEmptyState'
import { MobileHomeAppMoveBanner } from '../MobileHomeAppMoveBanner'
import { MobileHomeLostDrafts } from '../MobileHomeLostDrafts'
import { MobileHomeBotStrip } from '../bots/MobileHomeBotStrip'
import { GlidingSection } from './feed-section-motion'
import {
  MobileHomeTabHeader,
  useMobileHomeTabTitle,
  MobileHomeTabTitle
} from './MobileHomeTabHeader'
import { useOrderHold } from './use-list-order-hold'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { FeedSearch, type FeedSearchProps } from '../search/FeedSearch'
import { MobileHomeAnnouncementCard } from '../MobileHomeAnnouncementCard'
import { MobileHomeSignedOutNotice } from '../MobileHomeSignedOutNotice'
import { feedBots, feedReplies } from '../feed-replies'
import { MobileHomeFeedStatus, type MobileHomeFeedStatusHandlers } from '../MobileHomeFeedStatus'
import { MobileHomeReplies } from '../MobileHomeReplies'
import { MobileHomeActiveAgents, MobileHomeRecentChats } from '../MobileHomeActiveAgents'
import { useHomeThreads } from '../use-home-threads'
import { useNoComputerConnected } from '../use-no-computer-connected'
import { useHomeComputerChrome } from '../scope/HomeComputerChrome'

/** Home's first tab: bots, what needs you, chats at work and lately moved, or the computers while none is connected. */
export function MobileHomeFeedTab(
  props: FeedSearchProps &
    MobileHomeFeedStatusHandlers & {
      bottomInset: number
      onPastePairingCode: (code: string) => void
      onOpenSettings: () => void
      onOpenSessions: () => void
      /** Set while More shows in this bar rather than only on a held tab. */
      onOpenMore?: () => void
      /** What needs you and shows on no tab. */
      moreBadge: number
    }
) {
  const colors = useMobileColors()
  const t = useMobileTranslation()
  const { isWideLayout, contentMaxWidth } = useResponsiveLayout()
  const { data } = props
  const chrome = useHomeComputerChrome()
  const scopedId = chrome?.scope.hostId ?? null
  const source = scopedId ? data.bots.scopedRows : data.bots.rows
  const botRows = useMemo(() => feedBots(source, scopedId), [source, scopedId])
  const replies = useMemo(
    () =>
      feedReplies(
        botRows,
        scopedId
          ? data.agentsNeedingYou.filter((row) => row.hostId === scopedId)
          : data.agentsNeedingYou,
        data.bots.folderSource.routes
      ),
    [botRows, data.agentsNeedingYou, scopedId, data.bots.folderSource.routes]
  )
  const threads = useHomeThreads(data, {
    active: props.active,
    hostFilter: scopedId,
    replies,
    botRows
  })
  const showsComputers = useNoComputerConnected(
    data.connectedHosts.length > 0,
    data.hostsConnecting
  )
  const [refreshing, setRefreshing] = useState(false)
  const animate = useFeedMotion(props.active)
  // Pull to refresh needs the fold settled after the scroll, not snapped.
  const tabTitle = useMobileHomeTabTitle({ refreshable: true })
  // APIMes: announcements come from the first connected desktop (each asks with its own APIMes key).
  const announcementHostId = data.connectedHosts[0]?.id
  const announcementClient =
    data.allClients.find((entry) => entry.hostId === announcementHostId)?.client ?? null
  // Settings lives here only, so it shows on every Feed state, pairing and loading included.
  const header = (
    <MobileHomeTabHeader
      tabTitle={tabTitle}
      trailing={
        <>
          {props.onOpenMore ? (
            <MoreButton badge={props.moreBadge} onPress={props.onOpenMore} />
          ) : null}
          <NavBarButton
            icon={Settings}
            accessibilityLabel={t('common.settings', 'Settings')}
            onPress={props.onOpenSettings}
          />
        </>
      }
    />
  )
  const pageTitle = <MobileHomeTabTitle />
  const hasComputers = data.hostCatalog.length > 0
  const orderHold = useOrderHold(props.active && hasComputers, tabTitle.scrollProps.onScroll)
  // Keychain reads can outlast the splash; show the title instead of a blank frame.
  if (!data.hostCatalogLoaded) {
    return (
      <>
        {header}
        {pageTitle}
      </>
    )
  }
  if (!hasComputers) {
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
  // Pull to refresh reads every connected computer's agents and workspaces again.
  const refresh = () => {
    setRefreshing(true)
    void data.refreshFeed().finally(() => setRefreshing(false))
  }
  const hostEntries = scopedId
    ? data.sortedHostCatalog.filter((host) => host.id === scopedId)
    : data.sortedHostCatalog
  const hasReplies = replies.rows.length > 0
  const hasThreads = threads.active.hasRows || threads.recent.hasRows
  const hasRows = hasReplies || hasThreads
  const sectionProps = {
    hosts: data.sortedHosts,
    handlers: props.agentHandlers,
    holdOrder: orderHold.holding,
    nameDesktop: threads.nameDesktop,
    pending: threads.pending,
    answered: threads.anyLive,
    onSeeAll: props.onOpenSessions
  }
  return (
    <>
      {header}
      <FeedSearch {...props}>
        <ScrollAnimated.ScrollView
          {...tabTitle.scrollProps}
          {...orderHold.scrollProps}
          contentContainerStyle={[
            { flexGrow: 1, paddingBottom: props.bottomInset },
            isWideLayout && { maxWidth: contentMaxWidth, width: '100%', alignSelf: 'center' }
          ]}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={refresh}
              tintColor={colors.textSecondary}
              colors={[colors.textSecondary]}
            />
          }
        >
          {pageTitle}
          <FeedMotionContext value={animate}>
            <FeedSection>
              <MobileHomeAppMoveBanner />
              <MobileHomeSignedOutNotice />
              <MobileHomeLostDrafts hosts={hostEntries} states={data.hostStates} />
              <MobileHomeAnnouncementCard client={announcementClient} active={props.active} />
            </FeedSection>
            <MobileHomeBotStrip
              active={props.active}
              holdOrder={orderHold.holding}
              rows={botRows}
              askingKeys={replies.askingKeys}
              onOpen={props.onOpenBot}
            />
            {hasReplies ? (
              <FeedSection>
                <MobileHomeReplies
                  key={scopedId}
                  rows={replies.rows}
                  bots={botRows}
                  now={data.agentList.now}
                  handlers={props.agentHandlers}
                  onOpenBot={props.onOpenBot}
                />
              </FeedSection>
            ) : null}
            {showsComputers ? null : (
              <>
                <FeedSection>
                  <MobileHomeActiveAgents
                    {...sectionProps}
                    rows={threads.active.rows}
                    placeholder={threads.active.placeholder}
                    first={!hasReplies}
                  />
                </FeedSection>
                <FeedSection>
                  <MobileHomeRecentChats
                    {...sectionProps}
                    rows={threads.recent.rows}
                    placeholder={threads.recent.placeholder}
                    first={!hasReplies && !threads.active.hasRows}
                  />
                </FeedSection>
              </>
            )}
            <FeedSection style={hasRows ? undefined : { flexGrow: 1 }}>
              <MobileHomeFeedStatus
                {...props}
                showsComputers={showsComputers}
                hasRows={hasRows}
                hasReplies={hasReplies}
                awaiting={threads.awaiting}
              />
            </FeedSection>
            <FeedSection>
              <MobileHomeAppUpdateCard />
            </FeedSection>
          </FeedMotionContext>
        </ScrollAnimated.ScrollView>
      </FeedSearch>
    </>
  )
}

function MoreButton(props: { badge: number; onPress: () => void }) {
  const t = useMobileTranslation()
  const styles = useThemedStyles(stylesSheet)
  const label = t('home.tabs.more', 'More')
  return (
    <View>
      <NavBarButton
        icon={LayoutGrid}
        accessibilityLabel={props.badge > 0 ? `${label}, ${props.badge}` : label}
        onPress={props.onPress}
      />
      <View style={styles.moreBadge} pointerEvents="none">
        <CountBadge count={props.badge} />
      </View>
    </View>
  )
}

/** Whether Feed's sections animate: only while Feed is the shown tab, from its second frame. */
const FeedMotionContext = createContext(false)

/**
 * Hidden tabs are display none, which removes their native views, and Reanimated reads that as an
 * unmount: animating then would fade ghosts over the next tab and drop the glide. So sections animate
 * only while Feed shows, starting a frame after it does, so coming back (or first opening) never
 * replays an entrance.
 */
function useFeedMotion(active: boolean): boolean {
  const [animate, setAnimate] = useState(false)
  useEffect(() => {
    if (!active) {
      setAnimate(false)
      return undefined
    }
    const frame = requestAnimationFrame(() => setAnimate(true))
    return () => cancelAnimationFrame(frame)
  }, [active])
  return active && animate
}

const ignoreLayout = () => {}

/** A Feed section that fades in as agents start, while the ones below glide to their place; one
 *  that goes simply leaves, as an exit animation would outlive a tab switch. */
function FeedSection({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const styles = useThemedStyles(stylesSheet)
  const animate = useContext(FeedMotionContext)
  // Reduce Motion: the fade stays; nothing slides.
  const reduceMotion = useReduceMotion()
  return (
    <GlidingSection
      fades={animate}
      glides={animate && !reduceMotion}
      style={[styles.content, style]}
      onLayout={ignoreLayout}
    >
      {children}
    </GlidingSection>
  )
}

const stylesSheet = themedStyleSheet(() => ({
  content: { paddingHorizontal: spacing.lg },
  moreBadge: { position: 'absolute', top: -2, right: -4 }
}))
