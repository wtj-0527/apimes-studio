import { createContext, useContext, useMemo, useRef, useState, type ReactNode } from 'react'
import { Text, View } from 'react-native'
import { isApimesForkActive } from '../../../src/shared/branding/apimes-fork-mode'
import { BottomDrawer } from '../components/bottom-drawer/BottomDrawer'
import { RouteBadge, routeStatusLabel } from '../components/host-connection/RouteBadge'
import { SheetHeader } from '../components/nav-bar/SheetHeader'
import { useHostDisplay } from '../host-descriptors/use-host-display'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { layout, spacing, type } from '../theme/mobile-theme'
import { useThemedStyles } from '../theme/themed-styles'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import { homeListStylesSheet } from './home-list-styles'
import { MobileHomeSectionHeading } from './MobileHomeSectionHeading'
import { RouteControls } from './RouteControls'
import { RouteSpeedRows } from './RouteSpeedRows'
import type { HomeHostRoute } from './use-home-host-routes'
import { useRouteSpeedTests, type RouteSpeedTests } from './use-route-speed-tests'

const NetworkContext = createContext<((hostId: string | null) => void) | null>(null)

/** Opens the routes sheet for one computer, or all of them; null where the sheet doesn't exist. */
export function useOpenHomeNetwork(): ((hostId: string | null) => void) | null {
  return useContext(NetworkContext)
}

/** APIMes: the routes sheet every Home route mark opens. */
export function HomeNetwork({
  routes,
  catalogAuthoritative,
  catalogLoaded,
  children
}: {
  routes: readonly HomeHostRoute[]
  catalogAuthoritative: boolean
  catalogLoaded: boolean
  children: ReactNode
}) {
  if (!isApimesForkActive()) {
    return children
  }
  return (
    <NetworkPanel
      routes={routes}
      empty={catalogAuthoritative ? 'empty' : catalogLoaded ? 'unknown' : 'loading'}
    >
      {children}
    </NetworkPanel>
  )
}

function NetworkPanel({
  routes,
  empty,
  children
}: {
  routes: readonly HomeHostRoute[]
  empty: 'empty' | 'unknown' | 'loading'
  children: ReactNode
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const list = useThemedStyles(homeListStylesSheet)
  const [selected, open] = useState<string | null | undefined>(undefined)
  const [expanded, setExpanded] = useState(false)
  const taps = useRef({ count: 0, at: 0 })
  const speed = useRouteSpeedTests(expanded)
  const shown = routes.filter((row) => !selected || row.id === selected)
  const close = () => {
    taps.current = { count: 0, at: 0 }
    setExpanded(false)
    open(undefined)
  }
  function onPeerTap() {
    const now = Date.now()
    const count = now - taps.current.at <= 600 ? taps.current.count + 1 : 1
    taps.current = { count, at: now }
    if (count === 5) {
      setExpanded(true)
    }
  }
  const openSheet = useMemo(() => (hostId: string | null) => open(hostId), [])
  return (
    <NetworkContext value={openSheet}>
      {children}
      {speed.page}
      <BottomDrawer visible={selected !== undefined} onClose={close}>
        <SheetHeader title={t('apimes.network.routesTitle', 'Connection routes')} onClose={close} />
        <View style={{ paddingHorizontal: layout.screenInset, paddingBottom: spacing.lg }}>
          <MobileHomeSectionHeading title={t('apimes.network.current', 'Current path')} first />
          {shown.length === 0 ? (
            <Text style={[type.body, { color: colors.textSecondary }]}>
              {routeStatusLabel(empty, t)}
            </Text>
          ) : (
            <View style={list.group}>
              {shown.map((row, index) => (
                <RouteRow
                  key={row.key}
                  row={row}
                  separated={index > 0}
                  speed={expanded ? speed : null}
                />
              ))}
              {expanded ? (
                <Text style={[type.footnote, { color: colors.textSecondary, padding: spacing.lg }]}>
                  {t(
                    'apimes.network.usage',
                    'Each test uses up to about 8 MB of data and does not switch your connection.'
                  )}
                </Text>
              ) : null}
            </View>
          )}
          <MobileHomeSectionHeading
            title={t('apimes.route.allowedTitle', 'Routes this phone may use')}
            first={false}
          />
          <RouteControls expanded={expanded} onPeerTap={onPeerTap} />
        </View>
      </BottomDrawer>
    </NetworkContext>
  )
}

function RouteRow(props: {
  row: HomeHostRoute
  separated: boolean
  speed: RouteSpeedTests | null
}) {
  const list = useThemedStyles(homeListStylesSheet)
  const title = useHostDisplay({ id: props.row.id, name: props.row.name }).title
  return (
    <>
      {props.separated ? <View style={[list.separator, list.fullSeparator]} /> : null}
      <View
        style={{
          paddingHorizontal: spacing.lg,
          paddingVertical: spacing.md,
          gap: spacing.xs
        }}
      >
        <Text style={list.title} numberOfLines={1}>
          {title}
        </Text>
        <RouteBadge status={props.row.status} />
        {props.speed ? <RouteSpeedRows row={props.row} title={title} speed={props.speed} /> : null}
      </View>
    </>
  )
}
