import { HomeNetworkButton } from '../MobileHomeNetwork'
import { useCallback, useMemo, useRef, type ReactNode } from 'react'
import { Animated, Platform, StyleSheet, View } from 'react-native'
import { NavBar } from '../../components/nav-bar/NavBar'
import { layout, spacing } from '../../theme/mobile-theme'
import { MobileHomeTabComputerLine, type HomeTabComputer } from './MobileHomeTabComputer'

export type MobileHomeTabTitleState = ReturnType<typeof useMobileHomeTabTitle>

// Scrolled this far, the bar draws its hairline over the list.
const DIVIDER_SCROLL = 8

/** A Home tab's scroll: no title folds under the bar any more, so it only fades the bar's hairline in. */
export function useMobileHomeTabTitle(_options: { refreshable?: boolean } = {}) {
  const scrollY = useRef(new Animated.Value(0)).current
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
        inputRange: [0, DIVIDER_SCROLL],
        outputRange: [0, 1],
        extrapolate: 'clamp'
      }),
    [scrollY]
  )
  // An empty state replaced the list, so nothing sits under the bar any more.
  const ref = useCallback(
    (node: unknown) => {
      if (!node) {
        scrollY.setValue(0)
      }
    },
    [scrollY]
  )
  return { dividerOpacity, scrollProps: { ref, onScroll, scrollEventThrottle: 16 } }
}

/** A Home tab's bar: no back and no title, its buttons trailing. */
export function MobileHomeTabHeader(props: {
  title: string
  tabTitle: MobileHomeTabTitleState
  /** At most two NavBarButtons. */
  hostId?: string | null
  trailing?: ReactNode
  computer?: HomeTabComputer | null
}) {
  return (
    <NavBar
      grouped
      leading={<HomeNetworkButton hostId={props.hostId} />}
      trailing={props.trailing}
      dividerOpacity={props.tabTitle.dividerOpacity}
    />
  )
}

/** The computer a tab shows, at the top of its list; tapping it picks another. Nothing without one. */
export function MobileHomeTabTitle(props: {
  title: string
  tabTitle: MobileHomeTabTitleState
  computer?: HomeTabComputer | null
}) {
  return props.computer ? (
    <View style={styles.computer}>
      <MobileHomeTabComputerLine computer={props.computer} />
    </View>
  ) : null
}

const styles = StyleSheet.create({
  computer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minWidth: 0,
    paddingHorizontal: layout.screenInset,
    paddingTop: spacing.xs,
    paddingBottom: spacing.md
  }
})
