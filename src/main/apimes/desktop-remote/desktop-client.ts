import { DesktopRelayInterrupted } from './desktop-links'
import {
  dialFailure,
  supportsResume,
  chooseRoute,
  discoverRoutes,
  failedPeers
} from './desktop-routes'
import { bindSignaling } from './desktop-probe'
import { desktopStats, type DesktopStats } from './desktop-stats'
import type WebSocket from 'ws'
import { openSealedFrame } from '../../../shared/remote-runtime/remote-runtime-sealed-frame'
import { selectDirect } from './desktop-direct'
import { dialPeer } from './desktop-peer'
import type { PeerSocket } from '../../../shared/apimes/p2p/peer-socket'
import { createPairedE2EEClientHandshake } from '../../../shared/remote-runtime/e2ee/paired-e2ee-client-handshake'
import { NODE_PAIRED_E2EE_PRIMITIVES } from '../../../shared/remote-runtime/e2ee/node/paired-e2ee-node-primitives'
import type { DesktopRoute } from '../../../shared/apimes/desktop-remote'
import type { AuthenticatedRuntimeChannelOpener } from '../../../shared/remote-runtime/control/remote-runtime-authenticated-channel'
import { RemoteRuntimeClientError } from '../../../shared/remote-runtime/remote-runtime-client-error'
import type { DesktopControl } from './desktop-control'

type Socket = WebSocket | PeerSocket
function exchange(s: Socket, text: string) {
  return new Promise<string>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), 12000)
    s.onmessage = (e) => {
      clearTimeout(t)
      resolve(String(e.data))
    }
    s.onclose = () => {
      clearTimeout(t)
      reject(new Error('closed'))
    }
    s.send(text)
  })
}
export async function authenticate(
  control: {
    grant: Pick<DesktopControl['grant'], 'hostId' | 'hostPublicKeyB64' | 'grantId'>
    api: Pick<DesktopControl['api'], 'sign'>
    stage?: string
  },
  s: Socket,
  caps: readonly string[],
  signal = false
) {
  const h = createPairedE2EEClientHandshake({
    primitives: NODE_PAIRED_E2EE_PRIMITIVES,
    hostPublicKeyB64: control.grant.hostPublicKeyB64,
    framing: 'v2',
    ...(signal
      ? { transport: 'relay', relayHostId: control.grant.hostId }
      : { transport: 'direct' })
  })
  if (h.acceptReadyText(await exchange(s, h.helloText())) !== 'accepted') {
    throw new Error('identity')
  }
  if (signal) {
    control.stage = 'signal_authentication'
  }
  const auth = await h.sealAuth(
    {
      kind: 'device-key',
      deviceId: `desktop:${control.grant.grantId}`,
      sign: async (bytes) => control.api.sign(bytes)
    },
    { clientCapabilities: caps }
  )
  const reply = h.channel.openText(await exchange(s, auth))
  if (!reply || h.classifyAuthReply(reply).kind !== 'authenticated') {
    throw new Error('identity')
  }
  return h
}
async function dial(
  control: DesktopControl,
  caps: readonly string[],
  plan: DesktopRoute[],
  stats: ReturnType<DesktopStats['dial']>
) {
  const { signaling, data } = await control.open()
  control.stage = 'signal_handshake'
  const signalHandshake = await authenticate(control, signaling, [], true)
  const c = signalHandshake.channel
  const request = async (method: string, offerSdp?: string) => {
    control.signal.throwIfAborted()
    const frame = await exchange(
      signaling,
      c.sealText(
        JSON.stringify({
          method,
          offerSdp,
          resume: method === 'addresses' ? 1 : undefined,
          probe: method === 'addresses' ? 1 : undefined
        })
      )
    )
    const plain = c.openText(frame)
    if (!plain) {
      throw new Error('signal')
    }
    return JSON.parse(plain)
  }
  control.stage = 'addresses'
  const response = await request('addresses')
  control.resumable = supportsResume(response)
  const { addresses, supportsProbe } = discoverRoutes(response)
  const { route, value } = await chooseRoute<{
    socket: Socket
    handshake?: Awaited<ReturnType<typeof authenticate>>
  }>(
    plan,
    {
      async direct() {
        control.stage = 'direct_handshake'
        const first = await selectDirect(addresses, control.signal, (s) =>
          authenticate(control, s, caps)
        )
        if (!first) {
          if (!control.signal.aborted && addresses.length) {
            control.directResult?.(false)
          }
          return null
        }
        control.stage = 'direct_confirmation'
        try {
          await request('direct')
        } catch (error) {
          if (!control.signal.aborted) {
            control.directResult?.(false)
          }
          throw error
        }
        control.directResult?.(true)
        return first
      },
      async relay() {
        if (!control.live()) {
          throw new Error('expired')
        }
        control.stage = 'relay_selection'
        await request('relay')
        return { socket: data }
      },
      peer: () => {
        control.stage = 'peer_selection'
        return dialPeer(control, stats, request)
      }
    },
    control.signal
  )
  if (!control.live()) {
    throw new Error('expired')
  }
  const selected = value.socket
  control.stage = `${route}_authentication`
  const handshake = value.handshake ?? (await authenticate(control, selected, caps))
  return {
    selected,
    route,
    channel: handshake.channel,
    handshake,
    signaling,
    signalHandshake,
    supportsProbe
  }
}

export function desktopOpener(
  control: DesktopControl,
  caps: readonly string[],
  plan: DesktopRoute[],
  onRoute: (route: DesktopRoute) => void
): AuthenticatedRuntimeChannelOpener {
  return (events) => {
    let transport: Awaited<ReturnType<typeof dial>> | undefined
    let stopped = false
    const stats = desktopStats.dial()
    const id = control.grant.grantId
    control.signal.addEventListener(
      'abort',
      () => {
        if (control.route === 'relay' && control.networkFailure) {
          failedPeers.set(id, performance.now() + 15000)
        }
        stats.finish(control.networkFailure)
        if (!stopped) {
          if (control.route === 'relay' && control.networkFailure && !control.denied) {
            return events.onClosed(new DesktopRelayInterrupted(), 'socket_error')
          }
          events.onClosed(
            new RemoteRuntimeClientError(
              'unavailable',
              control.failure ?? 'Desktop connection closed'
            ),
            'socket_close'
          )
        }
      },
      { once: true }
    )
    events.onTransportOpen()
    events.onAuthenticating()
    void dial(control, caps, plan, stats)
      .then((result) => {
        if (!control.live()) {
          return control.close()
        }
        control.stage = 'active'
        control.dataBuffered = () => result.selected.bufferedAmount
        control.connected(result.route)
        stats.authenticated(result.route)
        transport = result
        const { selected, route, handshake } = result
        bindSignaling(control, result, events.onBinary)
        selected.onclose = (event) => {
          if (route === 'peer' && control.live()) {
            stats.finish(true)
            failedPeers.set(id, performance.now() + 30000)
          }
          control.dataCloseCode = event.code
          control.stopWith('data_socket_close')
        }
        selected.onmessage = (e) => {
          if (!control.live()) {
            return control.close()
          }
          events.onAnswer()
          const value = e.data
          if (typeof value !== 'string' && !(value instanceof Uint8Array)) {
            return control.close()
          }
          stats.directBytes(value)
          const opened = openSealedFrame(handshake, value)
          if (opened.kind === 'text') {
            events.onText(opened.text)
          } else if (opened.kind === 'binary') {
            events.onBinary(opened.bytes)
          } else {
            control.close()
          }
        }
        onRoute(route)
        events.onAnswer()
        events.onAuthenticated()
      })
      .catch((error) => {
        try {
          if (error instanceof Error && error.message === 'no allowed route' && control.live()) {
            control.offline?.()
          }
          const unavailable =
            error instanceof Error &&
            ['peer_offline', 'relay_unavailable', 'fetch failed'].includes(error.message)
          const failed = !control.signal.aborted && (unavailable || control.live())
          if (
            failed &&
            control.stage === 'peer_selection' &&
            error instanceof Error &&
            error.message === 'timeout'
          ) {
            stats.peerFailed('connect_timeout')
          }
          stats.finish(failed)
        } catch {
          /* Always close the control, even if the failure cannot be classified. */
        }
        control.stopWith(dialFailure(control.stage, error))
      })
    const send = (body: string | Uint8Array) => {
      if (!transport || !control.live()) {
        return false
      }
      try {
        const { selected, channel } = transport
        const frame = typeof body === 'string' ? channel.sealText(body) : channel.sealBinary(body)
        selected.send(frame)
        stats.directBytes(frame)
        return true
      } catch {
        control.close()
        return false
      }
    }
    return {
      ok: true,
      channel: {
        state: () => (control.signal.aborted ? 'closed' : transport ? 'open' : 'connecting'),
        onStatusRoundTrip: stats.roundTrip,
        sendText: send,
        sendBinary: send,
        close: () => {
          stopped = true
          control.close()
        }
      }
    }
  }
}
