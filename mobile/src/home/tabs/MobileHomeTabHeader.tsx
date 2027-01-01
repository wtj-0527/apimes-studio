import { createContext, useContext, useRef, useCallback, useMemo, type ReactNode } from 'react'
import { Animated, Platform } from 'react-native'
import { HomeFleetSummary, HomeRouteButton, HomeScopeLine } from '../scope/HomeComputerChrome'
import { NavBar } from '../../components/nav-bar/NavBar'
import { NavBarButton } from '../../components/nav-bar/NavBarButton'
import { ChevronLeft } from '../../components/icons/app-icons'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'

/** Goes back from a page opened from More; null on a page with its own slot in the bar. */
export const HomeMoreBackContext = createContext<(() => void) | null>(null)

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

/** A Home tab's bar: no title; how many computers are online leads, the routes and the tab's buttons trail. */
export function MobileHomeTabHeader(props: {
  tabTitle: MobileHomeTabTitleState
  /** Names a page the bar may have no tab for; it takes the computers line's place. */
  title?: string
  /** At most two NavBarButtons, after the routes button. */
  trailing?: ReactNode
}) {
  const t = useMobileTranslation()
  const back = useContext(HomeMoreBackContext)
  return (
    <NavBar
      leading={
        back ? (
          <NavBarButton
            icon={ChevronLeft}
            accessibilityLabel={t('common.back', 'Back')}
            onPress={back}
          />
        ) : undefined
      }
      grouped
      startAligned
      title={props.title}
      center={props.title ? undefined : <HomeFleetSummary />}
      trailing={
        <>
          <HomeRouteButton />
          {props.trailing}
        </>
      }
      dividerOpacity={props.tabTitle.dividerOpacity}
    />
  )
}

/** The top of a tab's scroll: the computer strip that scopes every tab. */
export function MobileHomeTabTitle(props: { children?: ReactNode }) {
  return <HomeScopeLine>{props.children}</HomeScopeLine>
}
