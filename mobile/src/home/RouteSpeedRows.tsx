import { useSyncExternalStore } from 'react'
import { Pressable, Text, View } from 'react-native'
import { routeStatusLabel } from '../components/host-connection/RouteBadge'
import { p2pLimitedBy, type P2pDiagnosticsRecord } from '../diagnostics/p2p/p2p-diagnostics-records'
import type { RelaySpeed } from '../diagnostics/p2p/relay-speed-test'
import type { Translate } from '../i18n/mobile-i18n'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { spacing, type } from '../theme/mobile-theme'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import { onRoutesChanged, routeSettings } from '../transport/connection/route-settings'
import { latestForPair } from './home-network'
import type { HomeHostRoute } from './use-home-host-routes'
import type { RouteSpeedTests } from './use-route-speed-tests'

const MIB_IN_MB = 1.048576

/** What each of the two routes measured for one computer, and a button to measure it again. */
export function RouteSpeedRows({
  row,
  title,
  speed
}: {
  row: HomeHostRoute
  title: string
  speed: RouteSpeedTests
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const prefs = useSyncExternalStore(onRoutesChanged, routeSettings)
  const relay = speed.relay[row.key]
  const record = latestForPair(speed.records, row.key)
  const relayAllowed = !!prefs?.relay
  const rows = [
    {
      route: 'p2p' as const,
      name: routeStatusLabel('p2p', t),
      ready: !!prefs?.p2p && !!row.client,
      tested: !!record,
      result: prefs?.p2p ? peerResult(record, t) : t('apimes.network.off', 'Off')
    },
    {
      route: 'relay' as const,
      name: routeStatusLabel('relay', t),
      ready: relayAllowed && row.status !== 'auth',
      tested: !!relay,
      result: relayAllowed
        ? relayResult(relay, row.status === 'relay', t)
        : t('apimes.network.relayOff', 'Premium Relay is off')
    }
  ]
  return (
    <View style={{ gap: spacing.xs, paddingTop: spacing.xs }}>
      {rows.map(({ route, name, ready, tested, result }) => {
        const busy = speed.running?.key === row.key && speed.running.route === route
        const wait = speed.running ? 0 : speed.cooldowns.remaining(row.key, route)
        const disabled = !ready || !!speed.running || wait > 0
        const action =
          wait > 0
            ? t('apimes.network.wait', 'Test again in {{seconds}}s', { seconds: wait })
            : tested
              ? t('apimes.network.again', 'Retest')
              : t('apimes.network.test', 'Test speed')
        return (
          <View key={route} style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
            <View style={{ flex: 1 }}>
              <Text style={[type.footnote, { color: colors.textPrimary }]}>{name}</Text>
              <Text
                accessibilityLiveRegion="polite"
                style={[type.footnote, { color: colors.textSecondary }]}
              >
                {busy ? t('apimes.network.testing', 'Testing…') : result}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={[title, name, action].join(', ')}
              accessibilityState={{ busy, disabled }}
              disabled={disabled}
              hitSlop={spacing.sm}
              onPress={() => speed.test(row, route)}
              style={{ paddingVertical: spacing.sm }}
            >
              <Text
                style={[type.footnote, { color: disabled ? colors.textMuted : colors.accentBlue }]}
              >
                {action}
              </Text>
            </Pressable>
          </View>
        )
      })}
    </View>
  )
}

function measured(mbps: number, rttMs: number): string {
  return `${mbps.toFixed(mbps < 0.1 ? 2 : 1)} MB/s · ${rttMs} ms`
}

function relayResult(result: RelaySpeed | undefined, active: boolean, t: Translate): string {
  if (!result) {
    return t('apimes.network.none', 'Not tested')
  }
  if (result.ok) {
    return measured(result.mbps, result.rttMs)
  }
  switch (result.reason) {
    case 'off':
      return t('apimes.network.relayOff', 'Premium Relay is off')
    case 'upgrade':
      return t('apimes.network.upgrade', 'Update APIMes Studio on the computer')
    case 'busy':
      return t('apimes.network.busy', 'Connection busy. Try again later.')
    case 'down':
      return active
        ? t(
            'apimes.network.relayTestFailedActive',
            'The speed test failed. Your current connection is unaffected. Try again later.'
          )
        : t('apimes.network.relayDown', 'The relay speed test failed. Try again later.')
  }
}

function peerResult(record: P2pDiagnosticsRecord | undefined, t: Translate): string {
  if (!record) {
    return t('apimes.network.none', 'Not tested')
  }
  if (record.ok) {
    return record.p2pMBps != null && record.p2pRttMs != null
      ? measured(record.p2pMBps * MIB_IN_MB, record.p2pRttMs)
      : t('apimes.network.unavailable', 'Unavailable')
  }
  switch (record.failedAt) {
    case 'desktop-unsupported':
      return t('apimes.network.upgrade', 'Update APIMes Studio on the computer')
    case 'webview':
      return t('apimes.network.unsupported', 'Unavailable on this device')
    case 'not-owner-device':
      return t('apimes.network.owner', 'Only the owner’s paired phone can test')
    case 'busy':
      return t('apimes.network.busy', 'Connection busy. Try again later.')
    case 'connect':
      return limitedBy(record, t)
    case 'desktop':
    case 'failed':
    case 'gather':
    case 'gather-timeout':
    case 'measure':
    case undefined:
      return t('apimes.network.failed', 'Test failed')
  }
}

function limitedBy(record: P2pDiagnosticsRecord, t: Translate): string {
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
