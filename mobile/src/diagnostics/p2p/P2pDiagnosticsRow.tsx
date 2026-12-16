// APIMes fork layer: Troubleshoot's development-only P2P diagnostic. Runs a test against the first
// paired computer, keeps every result, and exports them; troubleshoot.tsx mounts it in dev builds.
import { useCallback, useEffect, useState } from 'react'
import { ActivityIndicator, Pressable, Share, Text, View } from 'react-native'
import { Radio } from 'lucide-react-native'
import { loadHosts } from '../../host-catalog/host-store'
import type { HostProfile } from '../../host-catalog/host-profile'
import { useHostClient } from '../../transport/connection/host-client-hooks'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { useThemedStyles } from '../../theme/themed-styles'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { ListGroup, ListRow } from '../../components/list/ListGroup'
import { SwitchRow } from '../../host-screen/workspace-options/workspace-option-rows'
import { troubleshootScreenStylesSheet } from '../troubleshoot-screen-styles'
import {
  clearP2pDiagnosticsRecords,
  loadP2pDiagnosticsAuto,
  loadP2pDiagnosticsRecords,
  saveP2pDiagnosticsAuto,
  summarizeP2pDiagnostics,
  type P2pDiagnosticsRecord
} from './p2p-diagnostics-records'
import { useP2pDiagnosticsRunner } from './use-p2p-diagnostics-runner'

function describe(record: P2pDiagnosticsRecord): string {
  if (!record.ok) {
    return `✗ ${record.failedAt ?? '?'} · ${record.phoneNat?.mapping ?? '?'} / ${record.desktopNat?.mapping ?? '?'}`
  }
  const pair = record.pair
    ? `${record.pair.local}→${record.pair.remote} ${record.pair.family}`
    : '?'
  const relay = record.relayMBps !== undefined ? ` · relay ${record.relayMBps} MB/s` : ''
  return `✓ ${pair} · ${record.connectMs} ms · ${record.p2pMBps} MB/s${relay}`
}

export function P2pDiagnosticsRow() {
  const styles = useThemedStyles(troubleshootScreenStylesSheet)
  const colors = useMobileColors()
  const t = useMobileTranslation()
  const [host, setHost] = useState<HostProfile | null>(null)
  const [records, setRecords] = useState<P2pDiagnosticsRecord[]>([])
  const [auto, setAuto] = useState(false)
  const [requested, setRequested] = useState(false)
  const { client } = useHostClient(requested && host ? host.id : undefined)
  const runner = useP2pDiagnosticsRunner()

  useEffect(() => {
    let stale = false
    void Promise.all([loadHosts(), loadP2pDiagnosticsRecords(), loadP2pDiagnosticsAuto()]).then(
      ([hosts, loaded, enabled]) => {
        if (!stale) {
          setHost(hosts[0] ?? null)
          setRecords(loaded)
          setAuto(enabled)
        }
      }
    )
    return () => {
      stale = true
    }
  }, [])

  useEffect(() => {
    if (!requested || client === null) {
      return
    }
    let stale = false
    void runner.run(client, 'manual').then(async () => {
      const loaded = await loadP2pDiagnosticsRecords()
      if (!stale) {
        setRecords(loaded)
        setRequested(false)
      }
    })
    return () => {
      stale = true
    }
  }, [requested, client])

  const toggleAuto = useCallback((enabled: boolean) => {
    setAuto(enabled)
    void saveP2pDiagnosticsAuto(enabled)
  }, [])
  const exportRecords = useCallback(() => {
    void Share.share({ message: JSON.stringify(records, null, 2) })
  }, [records])
  const clear = useCallback(() => {
    void clearP2pDiagnosticsRecords().then(() => setRecords([]))
  }, [])

  const summary = summarizeP2pDiagnostics(records)
  const last = records.at(-1)
  const busy = requested || runner.running
  return (
    <View>
      {runner.page}
      <Pressable
        style={({ pressed }) => [
          styles.diagnosticButton,
          pressed && styles.diagnosticButtonPressed,
          (busy || !host) && styles.diagnosticButtonDisabled
        ]}
        onPress={() => setRequested(true)}
        disabled={busy || !host}
      >
        {busy ? (
          <ActivityIndicator size="small" color={colors.textPrimary} />
        ) : (
          <Radio size={16} color={colors.textPrimary} />
        )}
        <Text style={styles.diagnosticButtonLabel}>
          {busy
            ? t('diagnostics.p2p.running', 'Testing P2P…')
            : t('diagnostics.p2p.run', 'Test P2P direct connection')}
        </Text>
      </Pressable>
      <ListGroup style={styles.group}>
        <SwitchRow
          label={t('diagnostics.p2p.auto', 'Test when the app opens')}
          detail={t('diagnostics.p2p.autoDetail', 'At most once an hour')}
          value={auto}
          onChange={toggleAuto}
        />
        <ListRow
          title={t('diagnostics.p2p.summary', 'Succeeded')}
          value={`${summary.successes} / ${summary.attempts} · IPv6 ${summary.ipv6Successes}${
            summary.medianSpeedup === null ? '' : ` · ×${summary.medianSpeedup.toFixed(1)}`
          }`}
        />
        {last ? (
          <ListRow title={t('diagnostics.p2p.last', 'Last')} subtitle={describe(last)} />
        ) : null}
        <ListRow title={t('diagnostics.p2p.export', 'Export results')} onPress={exportRecords} />
        <ListRow title={t('diagnostics.p2p.clear', 'Clear results')} destructive onPress={clear} />
      </ListGroup>
    </View>
  )
}
