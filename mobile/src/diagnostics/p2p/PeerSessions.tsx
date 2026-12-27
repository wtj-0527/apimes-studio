import { reportPeerNetwork } from '../../transport/connection/peer-lan'
import { useRef, useSyncExternalStore } from 'react'
import { View } from 'react-native'
import { WebView } from 'react-native-webview'
import { PeerSocket } from '../../../../src/shared/apimes/p2p/peer-socket'
import { SESSION_PAGE } from '../../../../src/shared/apimes/p2p/session-page'
import {
  encodeBase64Bytes,
  decodeCanonicalBase64Bytes
} from '../../transport/encryption/base64-byte-codec'
import { prepareMobileDeviceKeyAuthSession } from '../../transport/encryption/mobile-device-key-auth-session'
import { connect } from '../../transport/rpc/direct-rpc-connect'
import type { StableLogicalRpcClient } from '../../transport/connection/stable-logical-rpc-client'
import { showPassOf } from '../../account/computers/phone-pass'
import type { HostProfile } from '../../host-catalog/host-profile'
import { randomV4Uuid } from '../../platform/random-v4-uuid'
import { openPeerSession } from './p2p-diagnostics-rpc'

type Entry = {
  id: string
  socket: PeerSocket
  client: StableLogicalRpcClient
  lan?: boolean
  generation?: number
  write?: (frame: string) => void
}
let sessions: Entry[] = []
const listeners = new Set<() => void>()
function publish(next: Entry[]) {
  sessions = next
  for (const notify of listeners) {
    notify()
  }
}
function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
const snapshot = () => sessions
export function upgradePeer(
  client: StableLogicalRpcClient,
  host: HostProfile,
  signal: AbortSignal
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
  const socket = new PeerSocket({
    encode: encodeBase64Bytes,
    decode: decodeCanonicalBase64Bytes,
    write: (frame) => entry.write?.(frame),
    dispose: () => {
      signal.removeEventListener('abort', cancel)
      publish(sessions.filter((item) => item !== entry))
    }
  })
  const cancel = () => socket.close()
  const entry: Entry = { id: randomV4Uuid(), socket, client }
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
  publish([...sessions, entry])
  return client.migrateTo(next, 'p2p', 45000, stale).then(() => {
    entry.generation = generation + 1
    reportPeerNetwork(client, entry.generation, entry.lan === true)
  })
}
const source = {
  html: `<script>${SESSION_PAGE};startPeer().then(sdp=>window.ReactNativeWebView.postMessage(JSON.stringify({sdp}))).catch(()=>window.ReactNativeWebView.postMessage(JSON.stringify("closed")))</script>`,
  baseUrl: 'https://localhost'
}
function Channel({ entry }: { entry: Entry }) {
  const page = useRef<WebView>(null)
  const { socket } = entry
  const stop = () => socket.close()
  function receive(raw: string) {
    try {
      const event: unknown = JSON.parse(raw)
      if (event && typeof event === 'object' && 'lan' in event && typeof event.lan === 'boolean') {
        entry.lan = event.lan
        if (entry.generation !== undefined) {
          reportPeerNetwork(entry.client, entry.generation, event.lan)
        }
        return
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
      void openPeerSession(entry.client, entry.id, event.sdp)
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
  const entries = useSyncExternalStore(subscribe, snapshot)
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
