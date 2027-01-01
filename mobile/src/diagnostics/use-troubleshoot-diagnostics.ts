import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { HostInstance } from 'react-native'
import { Platform } from 'react-native'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { shownNow, useShown, useSignInKey } from '../account/computers/use-account-computers'
import type { HostCatalogEntry } from '../host-catalog/host-profile'
import { loadHostCatalog, loadHosts } from '../host-catalog/host-store'
import {
  startDiagnosticFetchTimeout,
  type DiagnosticFetchTimeout
} from './diagnostic-fetch-timeout'
import { formatEndpoint, testHostReachability, unreachableHostDetail } from './host-reachability'
import { isApimesForkActive } from '../../../src/shared/branding/apimes-fork-mode'
import { apimesCloud } from '../../../src/shared/branding/apimes-cloud'

/** The Premium Relay's health route (cloud/apps/relay, GET /health). */
const APIMES_RELAY_HEALTH_URL = `${apimesCloud().relayDirectorUrl ?? 'https://relay.apimes.com'}/health`

/** Whether the Premium Relay answers, within five seconds. */
async function relayAnswers(): Promise<boolean> {
  const check = startDiagnosticFetchTimeout(5000)
  try {
    const resp = await fetch(APIMES_RELAY_HEALTH_URL, { signal: check.signal })
    return resp.ok
  } catch {
    return false
  } finally {
    check.dispose()
  }
}
import type { CheckResult, DiagnosticStatus } from './troubleshoot-view'

export function useTroubleshootDiagnostics() {
  const t = useMobileTranslation()
  const [diagnosticStatus, setDiagnosticStatus] = useState<DiagnosticStatus>('idle')
  const [checks, setChecks] = useState<CheckResult[]>([])
  const [stored, setStored] = useState<HostCatalogEntry[] | null>(null)
  const shown = useShown(stored)
  const hostEndpoints = useMemo(() => shown?.map((host) => host.endpoint) ?? [], [shown])
  const signInKey = useSignInKey()
  const abortRef = useRef(false)
  const diagnosticRunRef = useRef(0)
  const activeInternetCheckRef = useRef<DiagnosticFetchTimeout | null>(null)

  useEffect(() => {
    let disposed = false
    const initialRunId = diagnosticRunRef.current
    void loadHostCatalog().then(
      (hosts) => {
        if (!disposed && diagnosticRunRef.current === initialRunId) {
          setStored(hosts)
        }
      },
      () => {
        // Keep default advice when the saved host catalog cannot be read.
      }
    )
    return () => {
      disposed = true
    }
  }, [signInKey])

  const rootRef = useCallback((node: HostInstance | null): void => {
    if (node !== null) {
      return
    }
    // Cancel diagnostics when the route detaches; a run can outlive the screen.
    abortRef.current = true
    diagnosticRunRef.current += 1
    activeInternetCheckRef.current?.dispose()
    activeInternetCheckRef.current = null
  }, [])

  const runDiagnostics = useCallback(async () => {
    const runId = diagnosticRunRef.current + 1
    diagnosticRunRef.current = runId
    abortRef.current = false
    activeInternetCheckRef.current?.dispose()
    activeInternetCheckRef.current = null
    setDiagnosticStatus('running')
    setChecks([])

    const results: CheckResult[] = []
    const isCurrentRun = () => !abortRef.current && diagnosticRunRef.current === runId

    try {
      const read = await loadHostCatalog()
      const catalog = shownNow(read)
      const hosts = catalog.flatMap(({ profile }) => profile ?? [])
      if (!isCurrentRun()) {
        return
      }
      setStored(read)
      results.push(
        hosts.length > 0
          ? {
              label: t('diagnostics.useTroubleshootDiagnostics.pairedHosts', 'Paired computers'),
              status: 'pass',
              detail: t('diagnostics.useTroubleshootDiagnostics.pairedCount', '{{count}} paired', {
                count: hosts.length
              })
            }
          : {
              label: t('diagnostics.useTroubleshootDiagnostics.pairedHosts', 'Paired computers'),
              status: 'fail',
              detail: t(
                'diagnostics.useTroubleshootDiagnostics.noPairedHosts',
                'None — scan a QR to pair'
              )
            }
      )
    } catch {
      results.push({
        label: t('diagnostics.useTroubleshootDiagnostics.pairedHosts', 'Paired computers'),
        status: 'warn',
        detail: t(
          'diagnostics.useTroubleshootDiagnostics.hostDataFailed',
          'Could not read computer data'
        )
      })
    }

    if (!isCurrentRun()) {
      return
    }
    setChecks([...results])

    const internetCheck = startDiagnosticFetchTimeout(5000)
    activeInternetCheckRef.current = internetCheck
    try {
      // APIMes: dns.google is blocked in mainland China; the Premium Relay is what the app needs anyway.
      const resp = await fetch(
        isApimesForkActive()
          ? APIMES_RELAY_HEALTH_URL
          : 'https://dns.google/resolve?name=example.com&type=A',
        { signal: internetCheck.signal }
      )
      if (!isCurrentRun()) {
        return
      }
      results.push(
        resp.ok
          ? {
              label: t('diagnostics.useTroubleshootDiagnostics.internet', 'Internet'),
              status: 'pass',
              detail: t('diagnostics.useTroubleshootDiagnostics.connected', 'Connected')
            }
          : {
              label: t('diagnostics.useTroubleshootDiagnostics.internet', 'Internet'),
              status: 'warn',
              detail: t(
                'diagnostics.useTroubleshootDiagnostics.unexpectedResponse',
                'Unexpected response'
              )
            }
      )
    } catch {
      if (!isCurrentRun()) {
        return
      }
      results.push({
        label: t('diagnostics.useTroubleshootDiagnostics.internet', 'Internet'),
        status: 'fail',
        detail: t('diagnostics.useTroubleshootDiagnostics.noConnection', 'No connection')
      })
    } finally {
      internetCheck.dispose()
      if (activeInternetCheckRef.current === internetCheck) {
        activeInternetCheckRef.current = null
      }
    }

    if (!isCurrentRun()) {
      return
    }
    setChecks([...results])

    try {
      const hosts = shownNow(await loadHosts())
      for (const host of hosts) {
        if (!isCurrentRun()) {
          return
        }
        const reachable = await testHostReachability(host.endpoint)
        // APIMes: a relay-paired host away from its network is reached through the Premium Relay; the
        // direct address not answering is expected then, not a fault.
        const viaRelay =
          !reachable && isApimesForkActive() && host.relay !== undefined && (await relayAnswers())
        if (!isCurrentRun()) {
          return
        }
        results.push({
          label: host.name,
          status: reachable || viaRelay ? 'pass' : 'fail',
          detail: reachable
            ? t('diagnostics.useTroubleshootDiagnostics.reachable', 'Reachable at {{endpoint}}', {
                endpoint: formatEndpoint(host.endpoint)
              })
            : viaRelay
              ? t('apimes.troubleshoot.viaRelay', 'Connects through the Premium Relay')
              : unreachableHostDetail(host.endpoint)
        })
        setChecks([...results])
      }
    } catch {
      results.push({
        label: t('diagnostics.useTroubleshootDiagnostics.hosts', 'Computers'),
        status: 'warn',
        detail: t('diagnostics.useTroubleshootDiagnostics.hostTestFailed', 'Could not test')
      })
    }

    if (!isCurrentRun()) {
      return
    }

    results.push({
      label: t('diagnostics.useTroubleshootDiagnostics.platform', 'Platform'),
      status: 'pass',
      detail: `${Platform.OS} ${Platform.Version ?? ''}`
    })

    setChecks([...results])
    setDiagnosticStatus('done')
  }, [t])

  return { rootRef, diagnosticStatus, checks, hostEndpoints, runDiagnostics }
}
