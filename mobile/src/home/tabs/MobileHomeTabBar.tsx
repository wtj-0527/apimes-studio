import { Platform, Pressable, StyleSheet, Text, View } from 'react-native'
import { useEffect, useState, type ReactNode } from 'react'
import Animated from 'react-native-reanimated'
import { ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated'
import { AgentSpinnerActiveContext } from '../../agents/presentation/agent-spinner-visibility'
import { pressFeedbackStyle } from '../../components/controls/press-feedback'
import { CountBadge } from '../../components/feedback/CountBadge'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useReduceMotion } from '../../platform/accessibility/use-reduced-motion'
import { useSoftKeyboard } from '../../platform/keyboard/keyboard-occlusion'
import { spacing, type } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { HOME_TAB_ICONS, type HomeTabIconProps } from './home-tab-icons'
import { HOME_BAR_SLOTS, type HomeDestinationId } from './home-tab-order'
import { HOME_EASE_OUT, type HomeBarItemId, type HomeTabId } from './home-tabs'

const HOME_RAIL_TAB_HEIGHT = 56
/** Five tabs with the gaps between them; a shorter strip keeps the bar at the bottom. */
export const HOME_RAIL_MIN_HEIGHT = 5 * HOME_RAIL_TAB_HEIGHT + 4 * spacing.sm

export const HOME_TAB_BAR_HEIGHT = 52

/** Things that need you, per destination. */
export type HomeTabBadges = Partial<Record<HomeDestinationId, number>>

export function useHomeTabLabels(): Record<HomeBarItemId, string> {
  const t = useMobileTranslation()
  return {
    feed: t('home.tabs.feed', 'Feed'),
    bots: t('home.tabs.bots', 'Bots'),
    agents: t('home.tabs.navigationSessions', 'Agents'),
    automations: t('home.tabs.automations', 'Automations'),
    computers: t('home.tabs.computers', 'Computers'),
    workspaces: t('homeSessions.segments.workspaces', 'Workspaces'),
    activity: t('home.tabs.activity', 'Activity'),
    usage: t('home.tabs.usage', 'Usage'),
    tasks: t('home.sections.tasks', 'Tasks'),
    artifacts: t('home.more.artifacts', 'Artifacts')
  }
}

/** A destination's count beside `shown`: Activity lists the same asks as Agents and Bots, so it counts only the rest. */
export function homeTabBadge(
  id: HomeBarItemId,
  shown: readonly HomeBarItemId[],
  badges: HomeTabBadges
): number {
  if (id === 'feed') {
    return 0
  }
  const own = badges[id] ?? 0
  if (id !== 'activity') {
    return own
  }
  const elsewhere = (['agents', 'bots'] as const).filter((other) => shown.includes(other))
  return Math.max(
    0,
    elsewhere.reduce((left, other) => left - (badges[other] ?? 0), own)
  )
}

/** What needs you and shows on no tab of the bar. Activity counts the same asks as Agents and Bots. */
export function homeMoreBadge(order: readonly HomeDestinationId[], badges: HomeTabBadges): number {
  const inBar = order.slice(0, HOME_BAR_SLOTS)
  const { activity = 0, agents = 0, bots = 0 } = badges
  const agentsShown = inBar.includes('agents')
  const botsShown = inBar.includes('bots')
  if (inBar.includes('activity') || (agentsShown && botsShown)) {
    return 0
  }
  const shown = (agentsShown ? agents : 0) + (botsShown ? bots : 0)
  return Math.max(activity - shown, agents + bots - shown)
}

/** Feed, then the first destinations in `order`; holding any tab opens the rest. */
export function MobileHomeTabBar(props: {
  order: readonly HomeDestinationId[]
  active: HomeTabId
  bottomInset: number
  /** Things that need you, per destination. */
  badges: HomeTabBadges
  onSelect: (id: HomeBarItemId) => void
  /** Absent in the More sheet's own preview of the bar. */
  openMore?: () => void
  /** Stood on end in a side strip, where the bar would otherwise take a row from the lists. */
  rail?: boolean
}) {
  const styles = useThemedStyles(stylesSheet)
  const { rail = false } = props
  const labels = useHomeTabLabels()
  const tabs = ['feed', ...props.order.slice(0, HOME_BAR_SLOTS)] as const
  return (
    <View
      // Why lg: some Android tablets report a gesture inset smaller than the visible pill (#41969).
      style={
        rail
          ? styles.rail
          : [styles.bar, { paddingBottom: Math.max(props.bottomInset, spacing.lg) }]
      }
      // Android has no 'tabbar' role and crashes on mount; iOS keeps its tab-bar trait.
      accessibilityRole={Platform.OS === 'ios' ? 'tabbar' : 'tablist'}
    >
      {tabs.map((tab) => (
        <TabButton
          key={tab}
          icon={HOME_TAB_ICONS[tab]}
          label={labels[tab]}
          selected={tab === props.active}
          rail={rail}
          badge={homeTabBadge(tab, tabs, props.badges)}
          onPress={() => props.onSelect(tab)}
          onLongPress={props.openMore}
        />
      ))}
    </View>
  )
}

function TabButton(props: {
  icon: (props: HomeTabIconProps) => React.JSX.Element
  label: string
  selected: boolean
  badge: number
  onPress: () => void
  onLongPress?: () => void
  rail: boolean
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const { icon: Icon, onLongPress } = props
  const tint = props.selected ? colors.textPrimary : colors.textMuted
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityLabel={props.badge > 0 ? `${props.label}, ${props.badge}` : props.label}
      accessibilityState={{ selected: props.selected }}
      accessibilityActions={
        onLongPress ? [{ name: 'longpress', label: t('home.tabs.more', 'More') }] : undefined
      }
      onAccessibilityAction={(event) => {
        if (event.nativeEvent.actionName === 'longpress') {
          onLongPress?.()
        }
      }}
      onPress={props.onPress}
      onLongPress={onLongPress}
      // A tab is a button, so it dims while held; it never scales.
      style={({ pressed }) => [
        props.rail ? styles.railTab : styles.tab,
        pressFeedbackStyle('button', pressed, { fill: colors.translucentFill, reduceMotion: false })
      ]}
    >
      <View style={styles.icon}>
        <Icon size={24} color={tint} active={props.selected} />
        <TabBadge count={props.badge} />
      </View>
      <Text style={[styles.label, { color: tint }]} numberOfLines={1}>
        {props.label}
      </Text>
    </Pressable>
  )
}

export function HomeTabPane(props: {
  visible: boolean
  spinnerActive: boolean
  children: ReactNode
}) {
  const styles = useThemedStyles(stylesSheet)
  return (
    <View style={props.visible ? styles.fill : styles.hidden}>
      <AgentSpinnerActiveContext value={props.spinnerActive}>
        {props.children}
      </AgentSpinnerActiveContext>
    </View>
  )
}

// The keyboard covers the tab bar, so it steps out and a tab's bottom search bar sits right on the keyboard.
export function HomeTabBarUnderKeyboard(props: { focused: boolean; children: ReactNode }) {
  const styles = useThemedStyles(stylesSheet)
  const keyboardUp = useSoftKeyboard().visible
  // Hidden, not unmounted, so its badges don't replay their entrance; a keyboard above Home leaves it be.
  return <View style={props.focused && keyboardUp && styles.hidden}>{props.children}</View>
}

const BADGE_IN_MS = 150
const BADGE_OUT_MS = 120
const BADGE_FROM_SCALE = 0.9

/**
 * Needs-you count on a tab: it fades in growing from 0.9, fades out when the count reaches 0, and
 * stays still while the count changes. Shared values, not layout animations: the tab bar hides with
 * display none under the keyboard, which a layout animation would read as an unmount and a remount.
 */
function TabBadge({ count }: { count: number }) {
  const styles = useThemedStyles(stylesSheet)
  const colors = useMobileColors()
  // Reduce Motion keeps the fade and drops the growth.
  const reduceMotion = useReduceMotion()
  const shown = count > 0
  // The count it fades out with once it reaches 0.
  const [lastCount, setLastCount] = useState(count)
  if (shown && count !== lastCount) {
    setLastCount(count)
  }
  // Seed from `shown` so a newly mounted overlay bar keeps existing badges steady instead of blinking them in.
  const progress = useSharedValue(shown ? 1 : 0)
  useEffect(() => {
    progress.set(
      withTiming(shown ? 1 : 0, {
        duration: shown ? BADGE_IN_MS : BADGE_OUT_MS,
        easing: HOME_EASE_OUT,
        reduceMotion: ReduceMotion.Never
      })
    )
  }, [progress, shown])
  // The page has no worklets transform, so it follows only the inputs named here.
  const style = useAnimatedStyle(
    () => ({
      opacity: progress.get(),
      transform: [
        { scale: reduceMotion ? 1 : BADGE_FROM_SCALE + (1 - BADGE_FROM_SCALE) * progress.get() }
      ]
    }),
    [progress, reduceMotion]
  )
  return (
    <Animated.View style={[styles.badgeAnchor, style]} pointerEvents="none">
      <CountBadge count={shown ? count : lastCount} ringColor={colors.bgBase} />
    </Animated.View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  bar: {
    flexDirection: 'row',
    paddingTop: 6,
    paddingHorizontal: spacing.xs,
    backgroundColor: colors.bgBase,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderSubtle
  },
  tab: {
    flex: 1,
    minHeight: 44,
    alignItems: 'center',
    gap: 3,
    paddingTop: 2
  },
  rail: { flex: 1, justifyContent: 'center', gap: spacing.sm },
  railTab: { height: HOME_RAIL_TAB_HEIGHT, alignItems: 'center', justifyContent: 'center', gap: 3 },
  icon: { width: 30, height: 26, alignItems: 'center', justifyContent: 'center' },
  label: type.tabLabel,
  // The pill starts 3 pt right of the glyph's centre and rises 5 pt over its top, so the glyph stays readable;
  // the anchor offsets the 2 pt ring and runs past the 30 pt icon box so "99+" never wraps.
  badgeAnchor: {
    position: 'absolute',
    top: -6,
    left: 16,
    right: -36,
    alignItems: 'flex-start'
  },
  fill: { flex: 1 },
  hidden: { display: 'none' }
}))
