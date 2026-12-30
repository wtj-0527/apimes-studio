import { onRoutesChanged, routeSettings } from '../../transport/connection/route-settings'
// APIMes fork layer: one P2P diagnostic run. A hidden WebView makes the offer and measures the
// DataChannel; the offer and answer travel over the existing encrypted RPC; the relay is measured
// the same way for comparison; the outcome is appended to the phone's records.
import { useCallback, useRef, useState, type ReactElement } from 'react'
import { StyleSheet, View } from 'react-native'
import { WebView, type WebViewMessageEvent } from 'react-native-webview'
import { getNetworkStateAsync } from 'expo-network'
import {
  P2P_DIAGNOSTICS_BULK_BYTES,
  P2P_DIAGNOSTICS_CONNECT_TIMEOUT_MS,
  P2P_DIAGNOSTICS_GATHER_GRACE_MS,
  P2P_DIAGNOSTICS_GATHER_TIMEOUT_MS,
  P2P_DIAGNOSTICS_STUN_URLS,
  classifyNatMapping,
  sdpCandidateLines
} from '../../../../src/shared/apimes/p2p/p2p-diagnostics-contract'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import { P2P_DIAGNOSTICS_PAGE_HTML } from './p2p-diagnostics-page'
import { closeP2pDiagnostics, measureRelay, openP2pDiagnostics } from './p2p-diagnostics-rpc'
import {
  appendP2pDiagnosticsRecord,
  type P2pDiagnosticsRecord,
  type P2pFailureStage,
  type P2pPairKind
} from './p2p-diagnostics-records'

type PageMessage =
  | { t: 'ready'; webrtc: boolean }
  | { t: 'offer'; sdp: string }
  | { t: 'result'; connectMs: number; pair: P2pPairKind | null; rttMs: number; mbps: number }
  | { t: 'error'; stage: P2pFailureStage; detail: string }

const PAGE_MESSAGE_TYPES = new Set(['ready', 'offer', 'result', 'error'])

// The page is ours and fixed; the type tag is all it can get wrong.
function isPageMessage(value: unknown): value is PageMessage {
  return (
    typeof value === 'object' &&
    value !== null &&
    't' in value &&
    typeof value.t === 'string' &&
    PAGE_MESSAGE_TYPES.has(value.t)
  )
}

class StageError extends Error {
  constructor(readonly stage: P2pFailureStage) {
    super(stage)
  }
}

export function useP2pDiagnosticsRunner(): {
  page: ReactElement | null
  running: boolean
  run: (
    client: RpcClient,
    trigger: P2pDiagnosticsRecord['trigger'],
    pairingKey?: string
  ) => Promise<P2pDiagnosticsRecord>
} {
  const [mounted, setMounted] = useState(false)
  const webview = useRef<WebView>(null)
  const waiter = useRef<((message: PageMessage) => void) | null>(null)
  const inbox = useRef<PageMessage[]>([])

  const nextMessage = useCallback(
    (ms: number, stage: P2pFailureStage) =>
      new Promise<PageMessage>((resolve, reject) => {
        const queued = inbox.current.shift()
        if (queued) {
          resolve(queued)
          return
        }
        const timer = setTimeout(() => {
          waiter.current = null
          reject(new StageError(stage))
        }, ms)
        waiter.current = (message) => {
          clearTimeout(timer)
          waiter.current = null
          resolve(message)
        }
      }),
    []
  )

  const onMessage = useCallback((event: WebViewMessageEvent) => {
    let message: unknown
    try {
      message = JSON.parse(event.nativeEvent.data)
    } catch {
      return
    }
    if (!isPageMessage(message)) {
      return
    }
    if (waiter.current) {
      waiter.current(message)
    } else {
      inbox.current.push(message)
    }
  }, [])

  const send = (message: object) =>
    webview.current?.injectJavaScript(`window.__p2p.handle(${JSON.stringify(message)});true;`)

  const run = useCallback(
    async (
      client: RpcClient,
      trigger: P2pDiagnosticsRecord['trigger'],
      pairingKey?: string
    ): Promise<P2pDiagnosticsRecord> => {
      const network = await getNetworkStateAsync()
        .then((state) => String(state.type ?? 'unknown'))
        .catch(() => 'unknown')
      const record: P2pDiagnosticsRecord = {
        at: Date.now(),
        trigger,
        pairingKey,
        network,
        phoneNat: null,
        desktopNat: null,
        ok: false
      }
      const sessionId = `p2p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
      const controller = new AbortController()
      inbox.current = []
      setMounted(true)
      const cancelIfDisabled = () => {
        const prefs = routeSettings()
        if (!prefs?.p2p) {
          controller.abort()
          send({ t: 'stop' })
          setMounted(false)
          waiter.current?.({ t: 'error', stage: 'webview', detail: 'disabled' })
        }
      }
      const unsubscribePolicy = onRoutesChanged(cancelIfDisabled)
      let opened = false
      try {
        cancelIfDisabled()
        if (controller.signal.aborted) {
          throw new StageError('webview')
        }
        const ready = await nextMessage(10_000, 'webview')
        if (ready.t !== 'ready' || !ready.webrtc) {
          throw new StageError('webview')
        }
        send({
          t: 'start',
          stunUrls: P2P_DIAGNOSTICS_STUN_URLS,
          gatherMs: P2P_DIAGNOSTICS_GATHER_TIMEOUT_MS,
          graceMs: P2P_DIAGNOSTICS_GATHER_GRACE_MS
        })
        const offer = await nextMessage(P2P_DIAGNOSTICS_GATHER_TIMEOUT_MS + 5_000, 'gather')
        if (offer.t !== 'offer') {
          throw new StageError(offer.t === 'error' ? offer.stage : 'gather')
        }
        record.phoneNat = classifyNatMapping(sdpCandidateLines(offer.sdp))
        if (controller.signal.aborted) {
          throw new StageError('webview')
        }
        const answer = await openP2pDiagnostics(client, sessionId, offer.sdp).catch(() => {
          throw new StageError('desktop')
        })
        if (!answer.ok) {
          throw new StageError(answer.reason)
        }
        opened = true
        if (controller.signal.aborted) {
          throw new StageError('webview')
        }
        record.desktopNat = answer.desktopNat
        send({
          t: 'answer',
          sdp: answer.answerSdp,
          connectMs: P2P_DIAGNOSTICS_CONNECT_TIMEOUT_MS,
          bulkBytes: P2P_DIAGNOSTICS_BULK_BYTES
        })
        const result = await nextMessage(P2P_DIAGNOSTICS_CONNECT_TIMEOUT_MS + 90_000, 'measure')
        if (result.t !== 'result') {
          throw new StageError(result.t === 'error' ? result.stage : 'measure')
        }
        Object.assign(record, {
          ok: true,
          connectMs: result.connectMs,
          pair: result.pair ?? undefined,
          p2pRttMs: result.rttMs,
          p2pMBps: round(result.mbps)
        })
      } catch (error) {
        record.failedAt = error instanceof StageError ? error.stage : 'measure'
      } finally {
        unsubscribePolicy()
        // The comparison reads use the live RPC session, which can itself be direct.
        if (opened && client.getState() === 'connected') {
          const generation = client.getGeneration?.()
          const path = client.getActivePath?.()
          const unsubscribe = client.onStateChange((state) => {
            if (state !== 'connected') {
              controller.abort()
            }
          })
          const sample = await measureRelay(
            client,
            P2P_DIAGNOSTICS_BULK_BYTES / 2,
            controller.signal
          ).catch(() => null)
          unsubscribe()
          if (
            sample &&
            Number.isFinite(sample.mbps) &&
            !controller.signal.aborted &&
            generation === client.getGeneration?.() &&
            path === client.getActivePath?.()
          ) {
            if (path === 'relay') {
              record.relayRttMs = sample.rttMs
              record.relayMBps = round(sample.mbps)
            } else if (path === 'lan' || path === 'tailscale') {
              record.directRttMs = sample.rttMs
              record.directMBps = round(sample.mbps)
            }
          }
        }
        controller.abort()
        send({ t: 'stop' })
        if (opened) {
          await closeP2pDiagnostics(client, sessionId)
        }
        setMounted(false)
      }
      await appendP2pDiagnosticsRecord(record).catch(() => null)
      return record
    },
    [nextMessage]
  )

  const page = mounted ? (
    <View
      style={styles.hidden}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <WebView
        ref={webview}
        source={{ html: P2P_DIAGNOSTICS_PAGE_HTML, baseUrl: 'https://localhost' }}
        originWhitelist={['*']}
        onMessage={onMessage}
        javaScriptEnabled
      />
    </View>
  ) : null

  return { page, running: mounted, run }
}

const styles = StyleSheet.create({ hidden: { width: 0, height: 0, opacity: 0 } })

function round(value: number): number {
  return Math.round(value * 100) / 100
}
