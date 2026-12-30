import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode
} from 'react'
import { Pressable, Text, View } from 'react-native'
import { isApimesForkActive } from '../../../src/shared/branding/apimes-fork-mode'
import { BottomDrawer } from '../components/bottom-drawer/BottomDrawer'
import { RouteBadge, routeStatusLabel } from '../components/host-connection/RouteBadge'
import { SheetHeader } from '../components/nav-bar/SheetHeader'
import {
  loadP2pDiagnosticsRecords,
  p2pLimitedBy,
  type P2pDiagnosticsRecord
} from '../diagnostics/p2p/p2p-diagnostics-records'
import { useP2pDiagnosticsRunner } from '../diagnostics/p2p/use-p2p-diagnostics-runner'
import { useHostDisplay } from '../host-descriptors/use-host-display'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { layout, spacing, type } from '../theme/mobile-theme'
import { useThemedStyles } from '../theme/themed-styles'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import { onRoutesChanged, routeSettings } from '../transport/connection/route-settings'
import { homeListStylesSheet } from './home-list-styles'
import { latestForPair } from './home-network'
import { MobileHomeSectionHeading } from './MobileHomeSectionHeading'
import { RouteControls } from './RouteControls'
import type { HomeHostRoute } from './use-home-host-routes'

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
  const [records, setRecords] = useState<P2pDiagnosticsRecord[]>([])
  const [testing, setTesting] = useState<string | null>(null)
  // Five taps on the P2P route reveal the per-computer P2P test, a support tool.
  const [expanded, setExpanded] = useState(false)
  const taps = useRef({ count: 0, at: 0 })
  const locked = useRef(false)
  const runner = useP2pDiagnosticsRunner()
  useEffect(() => {
    if (!expanded) {
      return
    }
    let stale = false
    void loadP2pDiagnosticsRecords().then((saved) => {
      if (!stale) {
        setRecords(saved)
      }
    })
    return () => {
      stale = true
    }
  }, [expanded])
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
  async function test(row: HomeHostRoute) {
    if (locked.current || !routeSettings()?.p2p || row.client?.getState() !== 'connected') {
      return
    }
    locked.current = true
    setTesting(row.key)
    try {
      const record = await runner.run(row.client, 'manual', row.key)
      setRecords((old) => [...old, record])
    } finally {
      locked.current = false
      setTesting(null)
    }
  }
  const openSheet = useMemo(() => (hostId: string | null) => open(hostId), [])
  return (
    <NetworkContext value={openSheet}>
      {children}
      {runner.page}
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
                  expanded={expanded}
                  record={latestForPair(records, row.key)}
                  testing={testing}
                  onTest={() => void test(row)}
                />
              ))}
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
  expanded: boolean
  record: P2pDiagnosticsRecord | undefined
  testing: string | null
  onTest: () => void
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const list = useThemedStyles(homeListStylesSheet)
  const title = useHostDisplay({ id: props.row.id, name: props.row.name }).title
  const prefs = useSyncExternalStore(onRoutesChanged, routeSettings)
  const busy = props.testing === props.row.key
  const disabled = !!props.testing || !props.row.client || !prefs?.p2p
  const action = busy
    ? t('diagnostics.p2p.running', 'Testing P2P…')
    : props.record
      ? t('apimes.network.retry', 'Retest P2P')
      : t('diagnostics.p2p.run', 'Test P2P direct connection')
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
        {props.expanded ? (
          <>
            <TestResult record={props.record} />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={[title, action].join(', ')}
              accessibilityState={{ busy, disabled }}
              disabled={disabled}
              onPress={props.onTest}
              style={{ paddingVertical: spacing.sm }}
            >
              <Text
                style={[type.navAction, { color: disabled ? colors.textMuted : colors.accentBlue }]}
              >
                {action}
              </Text>
            </Pressable>
          </>
        ) : null}
      </View>
    </>
  )
}

function failureLabel(record: P2pDiagnosticsRecord, t: ReturnType<typeof useMobileTranslation>) {
  if (record.failedAt !== 'connect') {
    return [
      t('apimes.network.failed', 'Test failed'),
      record.failedAt ?? routeStatusLabel('unknown', t)
    ].join(' · ')
  }
  switch (p2pLimitedBy(record)) {
    case 'phone':
      return t(
        'apimes.network.limitedPhone',
        'The phone’s network limits P2P, so only the relay works'
      )
    case 'computer':
      return t(
        'apimes.network.limitedComputer',
        'The computer’s network limits P2P, so only the relay works'
      )
    case 'both':
      return t('apimes.network.limitedBoth', 'Both networks limit P2P, so only the relay works')
    case null:
      return t('apimes.network.notConnected', 'The two sides did not connect')
  }
}

function TestResult({ record }: { record?: P2pDiagnosticsRecord }) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const p2p = routeStatusLabel('p2p', t)
  const missing = t('apimes.network.unavailable', 'Unavailable')
  const metric = (speed?: number, rtt?: number) =>
    speed != null && rtt != null ? `${speed} MiB/s · ${rtt} ms` : missing
  const outcome = !record
    ? t('apimes.network.none', 'Not tested')
    : record.ok
      ? t('apimes.network.ok', 'Succeeded')
      : record.failedAt === 'desktop-unsupported' || record.failedAt === 'webview'
        ? t('apimes.network.unsupported', 'Unavailable on this device')
        : record.failedAt === 'not-owner-device'
          ? t('apimes.network.owner', 'Only the owner’s paired phone can test')
          : failureLabel(record, t)
  return (
    <Text accessibilityLiveRegion="polite" style={[type.footnote, { color: colors.textSecondary }]}>
      {t('diagnostics.p2p.last', 'Last')} {p2p} · {outcome}
      {record
        ? [
            '',
            new Date(record.at).toLocaleString(),
            [p2p, metric(record.p2pMBps, record.p2pRttMs)].join(' · '),
            record.directMBps != null && record.directRttMs != null
              ? [routeStatusLabel('direct', t), metric(record.directMBps, record.directRttMs)].join(
                  ' · '
                )
              : record.relayMBps != null && record.relayRttMs != null
                ? [routeStatusLabel('relay', t), metric(record.relayMBps, record.relayRttMs)].join(
                    ' · '
                  )
                : null
          ]
            .filter((line) => line !== null)
            .join('\n')
        : null}
    </Text>
  )
}
