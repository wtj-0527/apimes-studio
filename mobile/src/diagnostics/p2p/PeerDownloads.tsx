import { PeerSessions } from './PeerSessions'
import { recomputeOn } from '../../hooks/recompute-on'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { useEffect, useRef, useSyncExternalStore } from 'react'
import { View } from 'react-native'
import { WebView } from 'react-native-webview'
import { isApimesForkActive } from '../../../../src/shared/branding/apimes-fork-mode'
import { P2P_DIAGNOSTICS_STUN_URLS } from '../../../../src/shared/apimes/p2p/p2p-diagnostics-contract'
import { randomV4Uuid } from '../../platform/random-v4-uuid'
import { appItem } from '../../storage/app-storage-names'
import {
  connected,
  configureDownloads,
  current,
  downloads,
  snapshot,
  stop,
  subscribe,
  type Peer
} from '../../transport/connection/peer-download'
import { closeP2pDiagnostics, openP2pDiagnostics, supportsPeerRanges } from './p2p-diagnostics-rpc'
import { P2P_DIAGNOSTICS_PAGE_HTML } from './p2p-diagnostics-page'

const key = appItem('downloads.stunConsent.v1')
let version = 0
let enabled = false
export function consent() {
  return enabled
}
function apply(value: boolean) {
  enabled = value
  configureDownloads(value ? randomV4Uuid : null)
}
export async function setConsent(value: boolean) {
  const token = ++version
  if (!value) {
    apply(false)
  }
  await AsyncStorage.setItem(key, value ? 'yes' : 'no')
  if (token === version) {
    apply(value)
  }
}
export function PeerDownloads() {
  const revision = useSyncExternalStore(subscribe, snapshot)
  useEffect(() => {
    if (!isApimesForkActive()) {
      return
    }
    const token = ++version
    void AsyncStorage.getItem(key)
      .then((value) => {
        if (token === version) {
          apply(value === 'yes')
        }
      })
      .catch(() => {})
    return () => {
      version++
      apply(false)
    }
  }, [])
  return (
    <>
      <PeerSessions />
      {recomputeOn([revision], downloads).map((peer) => (
        <Transfer key={peer.sessionId} peer={peer} />
      ))}
    </>
  )
}

const source = { html: P2P_DIAGNOSTICS_PAGE_HTML, baseUrl: 'https://localhost' }
function Transfer({ peer }: { peer: Peer }) {
  const page = useRef<WebView>(null)
  const { client, sessionId } = peer
  const fail = () => stop(peer)
  useEffect(
    () => () => {
      void closeP2pDiagnostics(client, sessionId)
    },
    [client, sessionId]
  )
  async function message(raw: string) {
    if (!current(peer)) {
      return fail()
    }
    const m = JSON.parse(raw)
    const send = (input: object) => {
      if (current(peer)) {
        page.current?.injectJavaScript(
          `window.__p2p.handle(${JSON.stringify({ ...input, download: true })});true;`
        )
      }
    }
    switch (m.t) {
      case 'ready':
        if (!m.webrtc || !(await supportsPeerRanges(client, sessionId))) {
          return fail()
        }
        send({ t: 'start', stunUrls: P2P_DIAGNOSTICS_STUN_URLS, gatherMs: 2000 })
        break
      case 'offer': {
        const reply = await openP2pDiagnostics(client, sessionId, m.sdp, true)
        if (!reply.ok) {
          return fail()
        }
        send({ t: 'answer', sdp: reply.answerSdp, connectMs: 6000 })
        break
      }
      case 'connected':
        connected(peer)
        break
      case 'range':
        if (typeof m.data !== 'string' || m.data.length > 524288) {
          return fail()
        }
        peer.pending.get(m.id)?.(m.data)
        break
      default:
        fail()
    }
  }
  return (
    <View
      style={{ height: 0, width: 0, opacity: 0 }}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <WebView
        ref={page}
        source={source}
        originWhitelist={['*']}
        onMessage={(event) => {
          void message(event.nativeEvent.data).catch(fail)
        }}
        onError={fail}
        onContentProcessDidTerminate={fail}
        onRenderProcessGone={fail}
      />
    </View>
  )
}
