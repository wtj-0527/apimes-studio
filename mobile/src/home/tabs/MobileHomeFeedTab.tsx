import { Settings } from '../../components/icons/app-icons'
import {
  createContext,
  Fragment,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode
} from 'react'
import { Animated as ScrollAnimated, RefreshControl, StyleSheet, View } from 'react-native'
import Animated, {
  css,
  type CSSAnimationProperties,
  FadeIn,
  ReduceMotion,
  withTiming,
  type LayoutAnimationsValues
} from 'react-native-reanimated'
import { NavBarButton } from '../../components/nav-bar/NavBarButton'
import { useReduceMotion } from '../../platform/accessibility/use-reduced-motion'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useResponsiveLayout } from '../../layout/responsive-layout'
import { MotionView } from '../../components/motion/css-transition'
import { spacing, type } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { phoneComputers } from '../../account/computers/phone-computers'
import type { HostCatalogEntry } from '../../host-catalog/host-profile'
import { MobileHomeAppUpdateCard } from '../MobileHomeAppUpdateCard'
import { MobileHomeAnnouncementCard } from '../MobileHomeAnnouncementCard'
import { MobileHomeEmptyState } from '../MobileHomeEmptyState'
import { MobileHomeHostList } from '../MobileHomeHostList'
import { MobileHomeAppMoveBanner } from '../MobileHomeAppMoveBanner'
import { MobileHomeLostDrafts } from '../MobileHomeLostDrafts'
import { MobileHomeSignedOutNotice } from '../MobileHomeSignedOutNotice'
import { MobileHomeBotStrip } from '../bots/MobileHomeBotStrip'
import { feedBots, feedReplies } from '../feed-replies'
import { homeListStylesSheet } from '../home-list-styles'
import { MobileHomeReplies } from '../MobileHomeReplies'
import { MobileHomeTasksSection } from '../MobileHomeTasksSection'
import { HOME_EASE_OUT } from './home-tabs'
import {
  MobileHomeTabTitle,
  MobileHomeTabHeader,
  useMobileHomeTabTitle
} from './MobileHomeTabHeader'
import { useHomeComputerChrome } from '../scope/HomeComputerChrome'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { FeedSearch, type FeedSearchProps } from '../search/FeedSearch'

/** Home's first tab: bots, pending replies, the computers, and Tasks. */
export function MobileHomeFeedTab(
  props: FeedSearchProps & {
    bottomInset: number
    onOpenHost: (host: HostCatalogEntry) => void
    onOpenHostActions: (host: HostCatalogEntry) => void
    onPairDesktop: () => void
    onPastePairingCode: (code: string) => void
    onOpenTasks: (hostId: string) => void
    onOpenSettings: () => void
  }
) {
  const colors = useMobileColors()
  const t = useMobileTranslation()
  const { isWideLayout, contentMaxWidth } = useResponsiveLayout()
  const { data } = props
  const chrome = useHomeComputerChrome()
  const scopedId = chrome?.scope.hostId ?? null
  const botRows = useMemo(() => feedBots(data.bots.rows, scopedId), [data.bots.rows, scopedId])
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
        <NavBarButton
          icon={Settings}
          accessibilityLabel={t('common.settings', 'Settings')}
          onPress={props.onOpenSettings}
        />
      }
    />
  )
  const pageTitle = <MobileHomeTabTitle />
  // Keychain reads can outlast the splash; show the title instead of a blank frame.
  if (!data.hostCatalogLoaded) {
    return (
      <>
        {header}
        {pageTitle}
      </>
    )
  }
  if (data.hostCatalog.length === 0) {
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
    const computers = phoneComputers.refresh().catch(() => undefined)
    void Promise.all([data.refreshAgents(), computers]).finally(() => setRefreshing(false))
  }
  const hostEntries = scopedId
    ? data.sortedHostCatalog.filter((host) => host.id === scopedId)
    : data.sortedHostCatalog
  const connectedHosts = scopedId
    ? data.connectedHosts.filter((host) => host.id === scopedId)
    : data.connectedHosts
  return (
    <>
      {header}
      <FeedSearch {...props}>
        <ScrollAnimated.ScrollView
          {...tabTitle.scrollProps}
          contentContainerStyle={[
            { paddingBottom: props.bottomInset },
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
              <MobileHomeLostDrafts
                hosts={hostEntries}
                states={data.hostStates}
                worktreeInfo={data.worktreeInfo}
              />
              <MobileHomeAnnouncementCard client={announcementClient} active={props.active} />
            </FeedSection>
            <MobileHomeBotStrip
              rows={botRows}
              askingKeys={replies.askingKeys}
              onOpen={props.onOpenBot}
            />
            {replies.rows.length > 0 ? (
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
            <FeedSection>
              <MobileHomeHostList
                autoConnectHostIds={data.autoConnectHostIds}
                first={!replies.rows.length}
                hostAttempts={data.hostAttempts}
                hostLastConnected={data.hostLastConnected}
                hostConnections={data.hostConnections}
                hosts={hostEntries}
                toConnect={scopedId ? [] : (chrome?.toConnect ?? [])}
                onConnect={chrome?.onConnect}
                hostStates={data.hostStates}
                needsYouByHost={data.needsYouByHost}
                worktreeInfo={data.worktreeInfo}
                onOpen={props.onOpenHost}
                onOpenActions={props.onOpenHostActions}
                onPairDesktop={props.onPairDesktop}
              />
            </FeedSection>
            <FeedSection>
              <MobileHomeTasksSection
                connections={data.hostConnections}
                connectedHosts={connectedHosts}
                onOpen={props.onOpenTasks}
              />
              <MobileHomeAppUpdateCard />
            </FeedSection>
          </FeedMotionContext>
        </ScrollAnimated.ScrollView>
      </FeedSearch>
    </>
  )
}

const SECTION_MOVE_MS = 220

// LinearTransition's glide, written out: the native bundle leaves Reanimated's transition presets out.
function sectionLayout(values: LayoutAnimationsValues) {
  'worklet'
  const timing = { duration: SECTION_MOVE_MS, easing: HOME_EASE_OUT }
  return {
    initialValues: { originY: values.currentOriginY, height: values.currentHeight },
    animations: {
      originY: withTiming(values.targetOriginY, timing),
      height: withTiming(values.targetHeight, timing)
    }
  }
}
// Reduce Motion keeps this fade (the glide is what it drops), so Reanimated mustn't skip it.
const SECTION_ENTERING = FadeIn.duration(180).easing(HOME_EASE_OUT).reduceMotion(ReduceMotion.Never)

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

/** A Feed section that fades in as agents start, while the ones below glide to their place; one
 *  that goes simply leaves, as an exit animation would outlive a tab switch. While `hold`, it keeps
 *  its first height, so partial arrivals move nothing and the settle eases once. */
function FeedSection({ children, hold = false }: { children: ReactNode; hold?: boolean }) {
  const styles = useThemedStyles(stylesSheet)
  const animate = useContext(FeedMotionContext)
  // Reduce Motion: the fade stays; nothing slides.
  const reduceMotion = useReduceMotion()
  const [held, setHeld] = useState<number | null>(null)
  return (
    <Animated.View
      style={[styles.content, hold && held !== null && { minHeight: held }]}
      onLayout={
        hold && held === null ? (event) => setHeld(event.nativeEvent.layout.height) : undefined
      }
      entering={animate ? SECTION_ENTERING : undefined}
      layout={animate && !reduceMotion ? sectionLayout : undefined}
    >
      {children}
    </Animated.View>
  )
}

const FEED_PULSE: CSSAnimationProperties = {
  animationName: css.keyframes({ from: { opacity: 1 }, to: { opacity: 0.55 } }),
  animationDuration: 600,
  animationDirection: 'alternate',
  animationIterationCount: 'infinite'
}
// Bots' dividers start at the title, past the 32 pt picture; agent and computer rows at their text.
const BOT_DIVIDER_INSET = spacing.lg + 32 + spacing.md

/**
 * Quiet stand-ins at each section's real row heights and leading shapes: a picture tile for bots, a
 * state dot for agents, a connection dot for computers. Hairlines sit where the real rows put theirs.
 */
export function FeedSkeletonRows(props: {
  kind: 'bots' | 'active' | 'computers'
  heights: readonly number[]
  /** Draws its own card: no real row shares it. */
  card?: boolean
  /** No bot hairlines, as in the Bots tab. */
  plain?: boolean
  revealed: boolean
  pulse: boolean
}) {
  const styles = useThemedStyles(skeletonSheet)
  const listStyles = useThemedStyles(homeListStylesSheet)
  const reduceMotion = useReduceMotion()
  if (props.heights.length === 0) {
    return null
  }
  const { kind } = props
  return (
    <MotionView
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        props.card && listStyles.group,
        !props.revealed ? styles.reserved : props.pulse && !reduceMotion ? FEED_PULSE : null
      ]}
    >
      {props.heights.map((height, at) => (
        <Fragment key={at}>
          {kind === 'active' && (at > 0 || !props.card) ? (
            <View style={listStyles.separator} />
          ) : null}
          <View style={[kind === 'bots' ? styles.botRow : styles.row, { height }]}>
            {kind === 'bots' && !props.plain && (at > 0 || !props.card) ? (
              <View style={styles.botDivider} />
            ) : null}
            {kind === 'bots' ? (
              <View style={styles.tile} />
            ) : (
              <View style={listStyles.status}>
                <View style={kind === 'active' ? styles.stateDot : styles.connectionDot} />
              </View>
            )}
            <View style={kind === 'bots' ? styles.botText : styles.text}>
              <View style={styles.titleLine}>
                <View style={styles.titleBar} />
              </View>
              <View style={[styles.subtitleLine, kind === 'active' && styles.activeSubtitle]}>
                <View style={styles.subtitleBar} />
              </View>
            </View>
          </View>
          {kind === 'computers' ? <View style={listStyles.separator} /> : null}
        </Fragment>
      ))}
    </MotionView>
  )
}

const stylesSheet = themedStyleSheet(() => ({
  content: { paddingHorizontal: spacing.lg }
}))

const skeletonSheet = themedStyleSheet((colors) => ({
  reserved: { opacity: 0 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md, paddingLeft: spacing.lg },
  botRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg
  },
  botDivider: {
    position: 'absolute',
    top: 0,
    right: 0,
    left: BOT_DIVIDER_INSET,
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.separator
  },
  tile: { width: 32, height: 32, borderRadius: 8, backgroundColor: colors.translucentFill },
  // A 12 pt agent state or 8 pt connection dot.
  stateDot: { width: 12, height: 12, borderRadius: 6, backgroundColor: colors.translucentFill },
  connectionDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.translucentFill },
  text: { flex: 1, paddingTop: 9 },
  botText: { flex: 1 },
  titleLine: { height: type.rowTitle.lineHeight, justifyContent: 'center' },
  subtitleLine: {
    height: type.rowSubtitle.lineHeight,
    marginTop: spacing.xxs,
    justifyContent: 'center'
  },
  activeSubtitle: { marginTop: 3 },
  titleBar: { width: '60%', height: 12, borderRadius: 6, backgroundColor: colors.translucentFill },
  subtitleBar: {
    width: '40%',
    height: 10,
    borderRadius: 6,
    backgroundColor: colors.translucentFill
  }
}))
