import { useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  Animated,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle
} from 'react-native'
import { ChevronDown } from '../icons/app-icons'
import { useReduceMotion } from '../../platform/accessibility/use-reduced-motion'
import { layout, pressedStyle, spacing, type } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { useWorkingSweep } from '../motion/use-working-motion'
import { MiddleCutFileName } from '../text/MiddleCutFileName'
import { NAV_BAR_BUTTON_SIZE, NAV_BAR_ICON_SIZE, NavBarButtonOnSheetContext } from './NavBarButton'

export const NAV_BAR_HEIGHT = 52
// Two equal action lanes leave less than 166 pt for the title below this width.
const COMPACT_BAR_WIDTH = 360
const HAIRLINE_FADE_PX = 12
/** Puts a trailing icon's edge, not its button's, on the page margin. */
const BAR_INSET = layout.screenInset - (NAV_BAR_BUTTON_SIZE - NAV_BAR_ICON_SIZE) / 2

export type NavBarScrollProps = {
  ref: (node: unknown) => void
  onScroll: ReturnType<typeof Animated.event>
  scrollEventThrottle: number
}

/** Scroll-only bottom hairline state shared by a sticky header and its scrollable list. `titleAfter` is the
 *  scroll offset where a name shown at the top of the list has gone, so the bar's title takes over. */
export function useNavBarScrollDivider(titleAfter = HAIRLINE_FADE_PX) {
  const scrollY = useRef(new Animated.Value(0)).current
  const reset = useCallback(() => {
    scrollY.setValue(0)
  }, [scrollY])
  const onScroll = useMemo(
    () =>
      Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], {
        useNativeDriver: Platform.OS !== 'web'
      }),
    [scrollY]
  )
  const dividerOpacity = useMemo(
    () =>
      scrollY.interpolate({
        inputRange: [0, HAIRLINE_FADE_PX],
        outputRange: [0, 1],
        extrapolate: 'clamp'
      }),
    [scrollY]
  )
  const titleOpacity = useMemo(
    () =>
      scrollY.interpolate({
        inputRange: [titleAfter - HAIRLINE_FADE_PX, titleAfter],
        outputRange: [0, 1],
        extrapolate: 'clamp'
      }),
    [scrollY, titleAfter]
  )
  const ref = useCallback(
    (node: unknown) => {
      if (!node) {
        scrollY.setValue(0)
      }
    },
    [scrollY]
  )
  return useMemo(
    () => ({
      dividerOpacity,
      titleOpacity,
      reset,
      scrollProps: {
        ref,
        onScroll,
        scrollEventThrottle: 16
      } satisfies NavBarScrollProps
    }),
    [dividerOpacity, onScroll, ref, reset, titleOpacity]
  )
}

type NavBarProps = {
  /** Usually the back button; a side-panel or close button where a screen has no back. */
  leading?: ReactNode
  /** Give a leading title the space left by the actions, including a labelled filter. */
  startAligned?: boolean | 'compact'
  title?: string
  /** From useNavBarScrollDivider: fades the title in on scroll; screen readers have it throughout. */
  titleOpacity?: Animated.AnimatedInterpolation<number>
  /** The title is a file name: a long one is cut in the middle so its extension stays. */
  fileTitle?: boolean
  /** Before the title, as a chat's avatar is. */
  titleLeading?: ReactNode
  /** One short line under the title: host, workspace, or a status. */
  subtitle?: ReactNode
  /** Replaces the title block, e.g. the session title that opens its details card. */
  center?: ReactNode
  /** At most two NavBarButtons; anything more belongs in the ⋯ menu. */
  trailing?: ReactNode
  /** A switcher or filter row under the title; it shares the bar's band, so the list slides under both. */
  accessory?: ReactNode
  style?: StyleProp<ViewStyle>
  /** On a grouped page (grey under white groups): the bar takes the page's grey, and its buttons a fill that reads on it. */
  grouped?: boolean
  /** Hides the static bottom hairline and fades one in from scroll via useNavBarScrollDivider. */
  dividerOpacity?: Animated.AnimatedInterpolation<number>
  /** From useRefreshHint: shown data is refreshing in the background. */
  refreshing?: boolean
}

// The one top bar: leading button, a centred compact title, and up to two trailing buttons.
export function NavBar({
  leading,
  startAligned: alignment = false,
  title,
  titleOpacity,
  fileTitle = false,
  titleLeading,
  subtitle,
  center,
  trailing,
  accessory,
  style,
  grouped = false,
  dividerOpacity,
  refreshing = false
}: NavBarProps) {
  const styles = useThemedStyles(stylesSheet)
  const [compact, setCompact] = useState(true)
  const adaptive = alignment === 'compact'
  const compactTitle = adaptive && compact
  const startAligned = alignment === true || compactTitle
  const plainTitle = (
    <Text style={styles.title} numberOfLines={1} accessibilityRole="header">
      {title}
    </Text>
  )
  const onSheet = useContext(NavBarButtonOnSheetContext)
  return (
    <NavBarButtonOnSheetContext value={grouped || onSheet}>
      <View
        style={[
          styles.chrome,
          grouped && styles.chromeGrouped,
          dividerOpacity && styles.chromeWithoutDivider,
          style
        ]}
      >
        <View
          style={[styles.bar, compactTitle && styles.compactBar]}
          onLayout={
            adaptive
              ? (event) => setCompact(event.nativeEvent.layout.width < COMPACT_BAR_WIDTH)
              : undefined
          }
        >
          {startAligned && !leading ? null : (
            <View style={[startAligned ? styles.fitSide : styles.side, styles.leading]}>
              {leading}
            </View>
          )}
          <View style={compactTitle ? styles.compact : startAligned ? styles.start : styles.center}>
            {center ?? (
              <>
                {title !== undefined && titleLeading ? (
                  <View style={styles.titleRow}>
                    {titleLeading}
                    <Text
                      style={[styles.title, styles.titleButtonText]}
                      numberOfLines={1}
                      accessibilityRole="header"
                    >
                      {title}
                    </Text>
                  </View>
                ) : title !== undefined && fileTitle ? (
                  <NavBarFileTitle title={title} />
                ) : title !== undefined && titleOpacity ? (
                  <Animated.View style={[styles.bounded, { opacity: titleOpacity }]}>
                    {plainTitle}
                  </Animated.View>
                ) : title !== undefined ? (
                  plainTitle
                ) : null}
                {subtitle !== undefined ? (
                  typeof subtitle === 'string' ? (
                    <Text style={styles.subtitle} numberOfLines={1}>
                      {subtitle}
                    </Text>
                  ) : (
                    <View style={[styles.subtitleRow, adaptive && styles.bounded]}>{subtitle}</View>
                  )
                ) : null}
              </>
            )}
          </View>
          <View style={[startAligned ? styles.fitSide : styles.side, styles.trailing]}>
            {trailing}
          </View>
        </View>
        {accessory !== undefined && accessory !== null ? (
          <View style={styles.accessory}>{accessory}</View>
        ) : null}
        {dividerOpacity ? (
          <Animated.View
            pointerEvents="none"
            style={[styles.divider, { opacity: dividerOpacity }]}
          />
        ) : null}
        {refreshing ? <NavBarRefreshLine /> : null}
      </View>
    </NavBarButtonOnSheetContext>
  )
}

// Sits on its parent's bottom edge so the title, subtitle and accessory never move.
export function NavBarRefreshLine() {
  const styles = useThemedStyles(stylesSheet)
  const reducedMotion = useReduceMotion()
  const sweep = useWorkingSweep(!reducedMotion)
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={styles.refreshTrack}
    >
      <Animated.View
        ref={sweep.ref}
        onLayout={sweep.onLayout}
        style={[styles.refreshSegment, reducedMotion ? styles.refreshSegmentStill : sweep.style]}
      />
    </View>
  )
}

function NavBarFileTitle({ title }: { title: string }) {
  const styles = useThemedStyles(stylesSheet)
  return (
    <View style={styles.fileTitle} accessible accessibilityRole="header" accessibilityLabel={title}>
      <MiddleCutFileName name={title} style={styles.title} />
    </View>
  )
}

/** A title that opens a picker, e.g. the diff screen's file name that opens Jump to file. */
export function NavBarTitleButton({
  title,
  fileTitle = false,
  subtitle,
  subtitleLead,
  onPress,
  accessibilityLabel
}: {
  title: string
  /** The title is a file name, cut in the middle so its extension stays. */
  fileTitle?: boolean
  subtitle?: string
  /** Before the subtitle and cut first when the line runs long, e.g. a folder before "Unstaged · 3 of 12". */
  subtitleLead?: string
  onPress: () => void
  accessibilityLabel: string
}) {
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={({ pressed }) => [styles.titleButton, pressed && pressedStyle]}
    >
      <View style={styles.titleButtonRow}>
        {fileTitle ? (
          <View style={styles.titleButtonText}>
            <MiddleCutFileName name={title} style={styles.title} />
          </View>
        ) : (
          <Text style={[styles.title, styles.titleButtonText]} numberOfLines={1}>
            {title}
          </Text>
        )}
        <ChevronDown size={14} color={colors.textSecondary} strokeWidth={2.2} />
      </View>
      {subtitle !== undefined && subtitleLead ? (
        <View style={styles.subtitleSplit}>
          <Text style={styles.subtitle} numberOfLines={1}>
            {subtitleLead}
          </Text>
          <Text style={[styles.subtitle, styles.subtitleKept]} numberOfLines={1}>
            {` · ${subtitle}`}
          </Text>
        </View>
      ) : subtitle !== undefined ? (
        <Text style={styles.subtitle} numberOfLines={1}>
          {subtitle}
        </Text>
      ) : null}
    </Pressable>
  )
}

/** Subtitle text for a custom subtitle row, e.g. beside a connection dot. */
export function NavBarSubtitleText({
  children,
  live = false
}: {
  children: ReactNode
  /** Screen readers say each change. */
  live?: boolean
}) {
  const styles = useThemedStyles(stylesSheet)
  return (
    <Text
      style={styles.subtitle}
      numberOfLines={1}
      accessibilityLiveRegion={live ? 'polite' : undefined}
    >
      {children}
    </Text>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  chrome: {
    backgroundColor: colors.bgBase,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle
  },
  bar: {
    height: NAV_BAR_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: BAR_INSET
  },
  accessory: {
    paddingBottom: spacing.sm
  },
  chromeGrouped: {
    backgroundColor: colors.groupedPage
  },
  chromeWithoutDivider: {
    borderBottomColor: 'transparent'
  },
  divider: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: -StyleSheet.hairlineWidth,
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.borderSubtle
  },
  refreshTrack: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: -StyleSheet.hairlineWidth,
    height: 2,
    overflow: 'hidden'
  },
  refreshSegment: {
    width: '28%',
    height: '100%',
    borderRadius: 1,
    backgroundColor: colors.textSecondary
  },
  refreshSegmentStill: {
    width: '100%',
    opacity: 0.45
  },
  fitSide: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, maxWidth: '60%' },
  compactBar: { gap: spacing.xs },
  compact: {
    marginLeft: spacing.xs - BAR_INSET,
    flex: 1,
    minWidth: 0,
    alignItems: 'flex-start',
    overflow: 'hidden'
  },
  start: {
    flex: 1,
    minWidth: 0,
    alignItems: 'flex-start',
    paddingLeft: layout.screenInset - BAR_INSET
  },
  // Equal sides reserve room for two buttons while keeping the title centred.
  side: {
    flex: 1,
    flexBasis: 0,
    minWidth: NAV_BAR_BUTTON_SIZE * 2 + spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm
  },
  // The chevron is narrower than its box, so it moves out as far as its 44 pt target allows; `left` keeps the title centred.
  leading: {
    left: spacing.xs - BAR_INSET
  },
  trailing: {
    justifyContent: 'flex-end'
  },
  center: {
    flexShrink: 1,
    maxWidth: '62%',
    alignItems: 'center'
  },
  title: {
    ...type.navTitle,
    color: colors.textPrimary
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    maxWidth: '100%'
  },
  subtitleSplit: {
    flexDirection: 'row',
    maxWidth: '100%'
  },
  subtitleKept: {
    flexShrink: 0
  },
  bounded: { maxWidth: '100%' },
  subtitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minWidth: 0,
    maxWidth: '100%'
  },
  // A blank subtitle (a host name still loading) keeps its line, so the title never jumps when it arrives.
  subtitle: {
    ...type.navSubtitle,
    minHeight: type.navSubtitle.lineHeight,
    color: colors.textSecondary,
    flexShrink: 1
  },
  titleButton: {
    alignItems: 'center',
    minHeight: 44,
    justifyContent: 'center',
    maxWidth: '100%'
  },
  titleButtonRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    maxWidth: '100%'
  },
  titleButtonText: {
    flexShrink: 1
  },
  fileTitle: {
    maxWidth: '100%'
  }
}))
