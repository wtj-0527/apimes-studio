import WebSocket from 'ws'
import { openSealedFrame } from '../../../shared/remote-runtime/remote-runtime-sealed-frame'
import { isIPv4 } from 'node:net'
import { answerPeer } from '../../host/electron-peer-session'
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
async function authenticate(
  control: DesktopControl,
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
function direct(address: string, signal: AbortSignal) {
  return new Promise<WebSocket>((resolve, reject) => {
    const url = new URL(address)
    if (
      url.protocol !== 'ws:' ||
      !isIPv4(url.hostname) ||
      url.username ||
      url.password ||
      url.pathname !== '/' ||
      url.search ||
      url.hash ||
      /^(0|127|169\.254|22[4-9]|23\d)\./.test(url.hostname) ||
      Number(url.port) < 1024
    ) {
      throw new Error('address')
    }
    const s = new WebSocket(url, { handshakeTimeout: 1500, perMessageDeflate: false })
    const stop = () => s.terminate()
    signal.addEventListener('abort', stop, { once: true })
    s.on('error', () => reject(new Error('network')))
    s.once('open', () => resolve(s))
  })
}
async function dial(control: DesktopControl, caps: readonly string[], skipPeer: boolean) {
  const { signaling, data } = await control.open()
  const signalHandshake = await authenticate(control, signaling, [], true)
  const c = signalHandshake.channel
  const request = async (method: string, offerSdp?: string) => {
    const frame = await exchange(signaling, c.sealText(JSON.stringify({ method, offerSdp })))
    const plain = c.openText(frame)
    if (!plain) {
      throw new Error('signal')
    }
    return JSON.parse(plain)
  }
  const addresses = await request('addresses')
  if (!Array.isArray(addresses) || addresses.length > 6) {
    throw new Error('addresses')
  }
  let selected: Socket = data
  let route: DesktopRoute = 'relay'
  let winner: WebSocket | undefined
  const first = await Promise.any(
    addresses.map(async (address) => {
      const s = await direct(address, control.signal)
      if (winner) {
        s.terminate()
        throw new Error('superseded')
      }
      winner = s
      return s
    })
  ).catch(() => null)
  if (first) {
    selected = first
    route = 'direct'
    await request('direct')
  } else if (!skipPeer) {
    let candidate: PeerSocket | undefined
    let abandoned = false
    let exchangePending: Promise<unknown> | undefined
    try {
      selected = await new Promise<PeerSocket>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('peer timeout')), 12000)
        void answerPeer(
          '',
          (s) => {
            if (abandoned) {
              return s.close()
            }
            candidate = s
            control.bindPeer(s)
            s.onopen = () => {
              clearTimeout(timer)
              resolve(s)
            }
            s.onclose = () => {
              clearTimeout(timer)
              reject(new Error('peer closed'))
            }
          },
          undefined,
          async (offer) => {
            if (abandoned) {
              throw new Error('timeout')
            }
            exchangePending = request('peer', offer)
            const answer = await exchangePending
            if (typeof answer !== 'string') {
              throw new Error('peer refused')
            }
            return answer
          }
        ).catch(reject)
      })
      route = 'peer'
    } catch {
      abandoned = true
      candidate?.close()
      await exchangePending?.catch(() => {})
    }
  }

  if (!control.live()) {
    throw new Error('expired')
  }
  if (route === 'relay') {
    await request('relay')
  }
  const handshake = await authenticate(control, selected, caps)
  return { selected, route, channel: handshake.channel, handshake, signaling, signalHandshake }
}
const failedPeers = new Map<string, number>()
export function desktopOpener(
  control: DesktopControl,
  caps: readonly string[],
  onRoute: (route: DesktopRoute) => void
): AuthenticatedRuntimeChannelOpener {
  return (events) => {
    let transport: Awaited<ReturnType<typeof dial>> | undefined
    let stopped = false
    const id = control.grant.grantId
    control.signal.addEventListener(
      'abort',
      () => {
        if (!stopped) {
          events.onClosed(
            new RemoteRuntimeClientError('unavailable', 'Desktop connection closed'),
            'socket_close'
          )
        }
      },
      { once: true }
    )
    events.onTransportOpen()
    events.onAuthenticating()
    void dial(control, caps, (failedPeers.get(id) ?? 0) > Date.now())
      .then((result) => {
        if (!control.live()) {
          return control.close()
        }
        transport = result
        const { selected, route, handshake } = result
        if (route === 'relay') {
          result.signaling.onmessage = (e) => {
            if (!control.live() || typeof e.data === 'string') {
              return control.close()
            }
            const frame = openSealedFrame(result.signalHandshake, e.data)
            if (frame.kind !== 'binary') {
              return control.close()
            }
            events.onBinary(frame.bytes)
          }
        }
        selected.onclose = () => {
          if (route === 'peer' && control.live()) {
            failedPeers.set(id, Date.now() + 30000)
          }
          control.close()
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
      .catch(control.close)
    const send = (body: string | Uint8Array) => {
      if (!transport || !control.live()) {
        return false
      }
      try {
        const { selected, channel } = transport
        selected.send(typeof body === 'string' ? channel.sealText(body) : channel.sealBinary(body))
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
