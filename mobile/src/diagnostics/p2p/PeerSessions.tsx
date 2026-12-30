import { reportPeerNetwork } from '../../transport/connection/peer-lan'
import type { ConnectionLogSink } from '../connection/connection-log-types'
import { PeerAttemptLog } from './peer-attempt-log'
import { useRef, useSyncExternalStore } from 'react'
import { View } from 'react-native'
import * as z from 'zod'
import { WebView } from 'react-native-webview'
import { SESSION_PAGE } from '../../../../src/shared/apimes/p2p/session-page'
import { prepareMobileDeviceKeyAuthSession } from '../../transport/encryption/mobile-device-key-auth-session'
import { connect } from '../../transport/rpc/direct-rpc-connect'
import type { StableLogicalRpcClient } from '../../transport/connection/stable-logical-rpc-client'
import { showPassOf } from '../../account/computers/phone-pass'
import type { HostProfile } from '../../host-catalog/host-profile'
import {
  openPeerChannel,
  peerChannels,
  subscribePeerChannels,
  type PeerChannel
} from '../../transport/connection/peer-channels'
import { openPeerSession } from './p2p-diagnostics-rpc'

export function upgradePeer(
  client: StableLogicalRpcClient,
  host: HostProfile,
  signal: AbortSignal,
  log?: ConnectionLogSink
) {
  const generation = client.getGeneration()
  const stale = () =>
    signal.aborted ||
    client.getGeneration() !== generation ||
    client.getActivePath() !== 'relay' ||
    client.getState() !== 'connected'
  if (stale()) {
    return Promise.reject(new Error('Signaling unavailable'))
  }
  const trace = new PeerAttemptLog(log)
  let onLan = false
  let moved: number | undefined
  const cancel = () => socket.close()
  const socket = openPeerChannel(
    async (offer, id) => {
      trace.offered(offer)
      try {
        const answer = await openPeerSession(client, id, offer)
        trace.answeredWith(answer)
        return answer
      } catch (error) {
        trace.unanswered(error)
        throw error
      }
    },
    (lan) => {
      onLan = lan
      if (moved !== undefined) {
        reportPeerNetwork(client, moved, lan)
      }
    },
    () => signal.removeEventListener('abort', cancel),
    (progress) => (progress === 'applied' ? trace.applied() : trace.checked(progress))
  )
  const next = connect(host.endpoint, host.deviceToken, host.publicKeyB64, {
    hostId: host.id,
    showPass: showPassOf(host),
    peerSocket: socket,
    prepareDeviceKeyAuth: (allowDeviceKey) =>
      prepareMobileDeviceKeyAuthSession({
        hostId: host.id,
        allowDeviceKey,
        deviceToken: host.deviceToken
      })
  })
  signal.addEventListener('abort', cancel)
  const stopWatching = next.onStateChange((state) => {
    if (state === 'handshaking') {
      trace.opened()
    } else if (state === 'connected') {
      trace.signedIn()
    }
  })
  return client
    .migrateTo(next, 'p2p', 45000, stale)
    .then(
      () => {
        trace.connected()
        moved = generation + 1
        reportPeerNetwork(client, moved, onLan)
      },
      (error: unknown) => {
        trace.failed(stale())
        throw error
      }
    )
    .finally(() => stopWatching())
}
const peerChecks = z.object({ heard: z.boolean(), answered: z.boolean() })
const source = {
  html: `<script>${SESSION_PAGE};startPeer().then(sdp=>window.ReactNativeWebView.postMessage(JSON.stringify({sdp}))).catch(()=>window.ReactNativeWebView.postMessage(JSON.stringify("closed")))</script>`,
  baseUrl: 'https://localhost'
}
function Channel({ entry }: { entry: PeerChannel }) {
  const page = useRef<WebView>(null)
  const { socket } = entry
  const stop = () => socket.close()
  function receive(raw: string) {
    try {
      const event: unknown = JSON.parse(raw)
      if (event && typeof event === 'object' && 'lan' in event && typeof event.lan === 'boolean') {
        return entry.onLan(event.lan)
      }
      if (event && typeof event === 'object' && 'applied' in event) {
        return entry.onProgress?.('applied')
      }
      if (event && typeof event === 'object' && 'checks' in event) {
        const checks = peerChecks.safeParse(event.checks)
        return checks.success ? entry.onProgress?.(checks.data) : undefined
      }
      if (typeof event === 'string') {
        return socket.receive(event)
      }
      if (
        !event ||
        typeof event !== 'object' ||
        !('sdp' in event) ||
        typeof event.sdp !== 'string' ||
        socket.readyState !== 0
      ) {
        return stop()
      }
      entry.write = (frame) =>
        page.current?.injectJavaScript(`writePeer(${JSON.stringify(frame)});true;`)
      void entry
        .negotiate(event.sdp, entry.id)
        .then((answer) => {
          if (!answer) {
            return stop()
          }
          page.current?.injectJavaScript(`answerPeer(${JSON.stringify(answer)});true;`)
        })
        .catch(stop)
    } catch {
      stop()
    }
  }
  return (
    <WebView
      ref={page}
      source={source}
      originWhitelist={['*']}
      onMessage={(e) => receive(e.nativeEvent.data)}
      onError={stop}
      onContentProcessDidTerminate={stop}
      onRenderProcessGone={stop}
    />
  )
}
export function PeerSessions() {
  const entries = useSyncExternalStore(subscribePeerChannels, peerChannels)
  return (
    <View
      style={{ width: 0, height: 0, opacity: 0 }}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {entries.map((entry) => (
        <Channel key={entry.id} entry={entry} />
      ))}
    </View>
  )
}
