import { recomputeOn } from '../hooks/recompute-on'
import { consent, setConsent } from '../diagnostics/p2p/PeerDownloads'
import { subscribe, snapshot, downloading } from '../transport/connection/peer-download'
import { Network } from 'lucide-react-native'
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  useState,
  type ReactNode
} from 'react'
import { Switch, Alert, Pressable, Text, View } from 'react-native'
import { isApimesForkActive } from '../../../src/shared/branding/apimes-fork-mode'
import { BottomDrawer } from '../components/bottom-drawer/BottomDrawer'
import { NavBarButton } from '../components/nav-bar/NavBarButton'
import { SheetHeader } from '../components/nav-bar/SheetHeader'
import {
  loadP2pDiagnosticsRecords,
  type P2pDiagnosticsRecord
} from '../diagnostics/p2p/p2p-diagnostics-records'
import { useP2pDiagnosticsRunner } from '../diagnostics/p2p/use-p2p-diagnostics-runner'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { spacing, type, layout } from '../theme/mobile-theme'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import { resolveHomeHostConnectionState } from '../transport/hosts/home-host-auto-connect'
import {
  currentPath,
  latestForPair,
  networkSummary,
  pairingKey,
  type NetworkStatus
} from './home-network'
import type { MobileHomeData } from './use-mobile-home-data'

function useNetworkLabels(): Record<NetworkStatus, string> {
  const t = useMobileTranslation()
  return {
    relay: t('apimes.connection.relay', 'APIMes relay'),
    direct: t('apimes.connection.direct', 'Direct'),
    p2p: 'P2P',
    offline: t('bots.list.offline', 'Offline'),
    auth: t('diagnostics.connectionDiagnosticsView.status.authFailed', 'Needs pairing again'),
    connecting: t('session.routeHelpers.connecting', 'Connecting'),
    reconnecting: t('session.routeHelpers.reconnecting', 'Reconnecting'),
    empty: t('diagnostics.connectionDiagnosticsView.noHosts', 'No paired hosts.'),
    loading: t('common.loading', 'Loading…'),
    unknown: t('common.unknown', 'Unknown')
  }
}

const NetworkContext = createContext<{
  rows: readonly { id: string; status: NetworkStatus }[]
  empty: NetworkStatus
  open: (id: string | null) => void
} | null>(null)

export function HomeNetworkButton({ hostId = null }: { hostId?: string | null }) {
  const network = useContext(NetworkContext)
  const labels = useNetworkLabels()
  const colors = useMobileColors()
  const t = useMobileTranslation()
  if (!network) {
    return null
  }
  const status = networkSummary(network.rows, hostId, network.empty)
  const color =
    status === 'relay'
      ? colors.agentQuestion
      : status === 'direct'
        ? colors.agentDone
        : status === 'p2p'
          ? colors.accentBlue
          : status === 'offline' || status === 'auth'
            ? colors.statusRed
            : colors.textMuted
  return (
    <NavBarButton
      icon={Network}
      iconColor={color}
      accessibilityLabel={[t('apimes.network.title', 'APIMes connections'), labels[status]].join(
        ', '
      )}
      onPress={() => network.open(hostId)}
    />
  )
}

export function HomeNetwork({ data, children }: { data: MobileHomeData; children: ReactNode }) {
  if (!isApimesForkActive()) {
    return children
  }
  return <NetworkPanel data={data}>{children}</NetworkPanel>
}

function NetworkPanel({ data, children }: { data: MobileHomeData; children: ReactNode }) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const labels = useNetworkLabels()
  const [selected, open] = useState<string | null | undefined>(undefined)
  const [records, setRecords] = useState<P2pDiagnosticsRecord[]>([])
  const [testing, setTesting] = useState<string | null>(null)
  const locked = useRef(false)
  const runner = useP2pDiagnosticsRunner()
  const visible = selected !== undefined
  useEffect(() => {
    if (!visible) {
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
  }, [visible])
  const { sortedHostCatalog, allClients, autoConnectHostIds, hostStates } = data
  const revision = useSyncExternalStore(subscribe, snapshot)
  const enabled = recomputeOn([revision], consent)
  const rows = useMemo(
    () =>
      recomputeOn([revision], () => {
        const clients = new Map(allClients.map((entry) => [entry.hostId, entry]))
        return sortedHostCatalog.map((host) => {
          const entry = clients.get(host.id)
          const state = resolveHomeHostConnectionState(
            host.id,
            entry?.state ?? hostStates[host.id],
            autoConnectHostIds
          )
          const status: NetworkStatus =
            host.credentialStatus === 'missing' || entry?.pairingRejected
              ? 'auth'
              : host.credentialStatus !== 'ready'
                ? 'unknown'
                : currentPath(
                    state,
                    entry && downloading(entry.client) ? 'p2p' : entry?.client.getActivePath?.()
                  )
          return {
            id: host.id,
            name: host.name,
            key: pairingKey(host),
            status,
            client:
              entry?.state === 'connected' &&
              host.credentialStatus === 'ready' &&
              !entry.pairingRejected
                ? entry.client
                : null
          }
        })
      }),
    [sortedHostCatalog, allClients, autoConnectHostIds, hostStates, revision]
  )
  const empty = data.hostCatalogAuthoritative
    ? 'empty'
    : data.hostCatalogLoaded
      ? 'unknown'
      : 'loading'
  const context = useMemo(() => ({ rows, empty, open }) as const, [rows, empty])
  const close = () => open(undefined)
  async function test(row: (typeof rows)[number]) {
    if (locked.current || !row.client || row.client.getState() !== 'connected') {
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
  return (
    <NetworkContext value={context}>
      {children}
      {runner.page}
      <BottomDrawer visible={visible} onClose={close}>
        <SheetHeader title={t('apimes.network.title', 'APIMes connections')} onClose={close} />
        <View style={{ paddingHorizontal: layout.screenInset, gap: spacing.md }}>
          <Text style={[type.footnote, { color: colors.textSecondary }]}>
            {t(
              'apimes.network.note',
              'Direct connects to your computer without the APIMes relay. Testing uses public STUN servers and about 12 MiB of data. It does not change your connection.'
            )}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
            <Text style={[type.footnote, { color: colors.textSecondary, flex: 1 }]}>
              {t(
                'apimes.network.consent',
                'Allow automatic P2P downloads on paired computers. Public STUN servers and the other device can see your public IP address.'
              )}
            </Text>
            <Switch
              accessibilityLabel={t(
                'apimes.network.consent',
                'Allow automatic P2P downloads on paired computers. Public STUN servers and the other device can see your public IP address.'
              )}
              value={enabled}
              onValueChange={(value) => {
                void setConsent(value).catch(() =>
                  Alert.alert(t('apimes.network.saveFailed', 'Could not save. Try again.'))
                )
              }}
            />
          </View>
          {!rows.length ? (
            <Text style={[type.body, { color: colors.textPrimary }]}>{labels[empty]}</Text>
          ) : null}
          {visible
            ? rows
                .filter((row) => !selected || row.id === selected)
                .map((row) => {
                  const record = latestForPair(records, row.key)
                  const busy = testing === row.key
                  const action = busy
                    ? t('diagnostics.p2p.running', 'Testing P2P…')
                    : record
                      ? t('apimes.network.retry', 'Retest P2P')
                      : t('diagnostics.p2p.run', 'Test P2P direct connection')
                  const disabled = !!testing || !row.client
                  return (
                    <View key={row.key} style={{ gap: spacing.xs }}>
                      <Text
                        accessibilityRole="header"
                        style={[type.navTitle, { color: colors.textPrimary }]}
                      >
                        {row.name}
                      </Text>
                      <Text style={[type.body, { color: colors.textPrimary }]}>
                        {t('apimes.network.current', 'Current path')} · {labels[row.status]}
                      </Text>
                      <TestResult record={record} />
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={[row.name, action].join(', ')}
                        accessibilityState={{ busy, disabled }}
                        disabled={disabled}
                        onPress={() => void test(row)}
                        style={{ paddingVertical: spacing.md }}
                      >
                        <Text
                          style={[
                            type.navAction,
                            { color: disabled ? colors.textMuted : colors.accentBlue }
                          ]}
                        >
                          {action}
                        </Text>
                      </Pressable>
                    </View>
                  )
                })
            : null}
        </View>
      </BottomDrawer>
    </NetworkContext>
  )
}

function TestResult({ record }: { record?: P2pDiagnosticsRecord }) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const labels = useNetworkLabels()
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
          : [t('apimes.network.failed', 'Test failed'), record.failedAt ?? labels.unknown].join(
              ' · '
            )
  return (
    <Text accessibilityLiveRegion="polite" style={[type.footnote, { color: colors.textSecondary }]}>
      {t('diagnostics.p2p.last', 'Last')} {labels.p2p} · {outcome}
      {record
        ? [
            '',
            new Date(record.at).toLocaleString(),
            [labels.p2p, metric(record.p2pMBps, record.p2pRttMs)].join(' · '),
            record.directMBps != null
              ? [labels.direct, metric(record.directMBps, record.directRttMs)].join(' · ')
              : record.relayMBps != null
                ? [labels.relay, metric(record.relayMBps, record.relayRttMs)].join(' · ')
                : [t('apimes.network.current', 'Current path'), missing].join(' · ')
          ].join('\n')
        : null}
    </Text>
  )
}
