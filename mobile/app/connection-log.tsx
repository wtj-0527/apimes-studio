import { useSettingsHostOrder } from '../src/settings/use-settings-host-order'
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { installedAppLabel, installedVersion } from '../src/installed-version'
import { loadP2pDiagnosticsRecords } from '../src/diagnostics/p2p/p2p-diagnostics-records'
import { pairingKey } from '../src/home/home-network'
import { clipboardReport } from '../src/diagnostics/transfer-failures'
import { Platform } from 'react-native'
import { folderOpenLog } from '../modules/apimes-mobile-web-shell/src/index'
import * as Clipboard from 'expo-clipboard'
import { loadHosts } from '../src/host-catalog/host-store'
import { connectionLogStore } from '../src/diagnostics/connection/persisted-connection-log-store'
import { useRpcClientContext } from '../src/transport/connection/client-context'
import { useHostClient } from '../src/transport/connection/host-client-hooks'
import {
  useConnectionPathStatus,
  useReconnectAttempt
} from '../src/transport/connection/client-context-connection-metrics'
import { useHostStatusGates } from '../src/transport/connection/host-status-gates'
import { ConnectionDiagnosticsScreen } from '../src/diagnostics/connection-diagnostics-screen'
import { createNativeDiagnosticsOperations } from '../src/diagnostics/native-diagnostics-operations'
import {
  readHydratedConnectionLog,
  resolveDiagnosticsHostId,
  type DiagnosticsHostSelection
} from '../src/diagnostics/connection-diagnostics-screen-data'
import { recomputeOn } from '../src/hooks/recompute-on'
import { NATIVE_APP_LOG_ID } from '../src/diagnostics/native-render-log'
import type { ConnectionLogEntry } from '../src/diagnostics/connection/connection-log-types'
import type { HostProfile } from '../src/host-catalog/host-profile'

// Keep empty snapshot identity stable or useSyncExternalStore rerenders forever.
const EMPTY_ENTRIES: readonly ConnectionLogEntry[] = []
const subscribeAppLog = (listener: () => void) =>
  connectionLogStore.subscribe(NATIVE_APP_LOG_ID, listener)
const getAppLog = () => connectionLogStore.get(NATIVE_APP_LOG_ID)

// Acquire client here so opening logs during host failure starts dialing and live logging.
export default function NativeConnectionLogRoute() {
  const clientContext = useRpcClientContext()
  const router = useRouter()
  const params = useLocalSearchParams<{ hostId?: string }>()
  const routeKey = useMemo(() => recomputeOn([params.hostId], () => ({})), [params.hostId])
  const [hosts, setHosts] = useState<HostProfile[]>([])
  const [manualSelection, setManualSelection] = useState<DiagnosticsHostSelection | null>(null)

  useEffect(() => {
    let stale = false
    void loadHosts().then((loaded) => {
      if (!stale) {
        setHosts(loaded)
      }
    })
    return () => {
      stale = true
    }
  }, [])

  const displayHosts = useSettingsHostOrder(hosts)
  const selectedId = resolveDiagnosticsHostId(hosts, params.hostId, manualSelection, routeKey)
  const selected = hosts.find((host) => host.id === selectedId) ?? null
  const { client, state } = useHostClient(selected?.id)
  const { desktopAppVersion, statusPending } = useHostStatusGates({
    hostId: selected?.id,
    client,
    connState: state
  })
  const reconnectAttempts = useReconnectAttempt(selected?.id)
  const { activePath, pendingPath } = useConnectionPathStatus(selected?.id)

  useEffect(() => {
    void readHydratedConnectionLog(connectionLogStore, NATIVE_APP_LOG_ID)
    if (selectedId) {
      void readHydratedConnectionLog(connectionLogStore, selectedId)
    }
  }, [selectedId])

  const subscribe = useCallback(
    (listener: () => void) =>
      selectedId ? connectionLogStore.subscribe(selectedId, listener) : () => {},
    [selectedId]
  )
  const getSnapshot = useCallback(
    () => (selectedId ? connectionLogStore.get(selectedId) : EMPTY_ENTRIES),
    [selectedId]
  )
  const hostEntries = useSyncExternalStore(subscribe, getSnapshot)
  const appEntries = useSyncExternalStore(subscribeAppLog, getAppLog)
  const entries = useMemo(
    () => [...hostEntries, ...appEntries].sort((a, b) => a.ts - b.ts),
    [hostEntries, appEntries]
  )
  const device = useMemo(
    () =>
      createNativeDiagnosticsOperations(
        selected,
        clientContext,
        statusPending ? null : desktopAppVersion
      ),
    [selected, clientContext, desktopAppVersion, statusPending]
  )

  return (
    <ConnectionDiagnosticsScreen
      device={device}
      host={selected}
      state={state}
      reconnectAttempts={reconnectAttempts}
      activePath={activePath}
      pendingPath={pendingPath}
      entries={entries}
      writeClipboard={async () => {
        const pairing = selected && pairingKey(selected)
        return Clipboard.setStringAsync(
          await clipboardReport({
            entries,
            state,
            reconnectAttempts,
            activePath,
            pendingPath,
            appVersion: installedAppLabel() ?? installedVersion() ?? undefined,
            folderOpens:
              Platform.OS === 'android' ? await folderOpenLog().catch(() => []) : undefined,
            p2pTests: (await loadP2pDiagnosticsRecords()).filter(
              (record) => pairing && record.pairingKey === pairing
            )
          })
        )
      }}
      onBack={() => router.back()}
      hosts={displayHosts}
      onSelectHost={(hostId) =>
        setManualSelection({ hostId, requestedHostId: params.hostId, routeKey })
      }
    />
  )
}
