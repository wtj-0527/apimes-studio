import { clientPath } from './desktop-client-path'
import { leasedPathId, resumeSecret, type DesktopPath } from '#shared/apimes/link-path/desktop-path'
import { desktopFeature } from '#shared/apimes/link-path/desktop-link-features'
import { authenticate, exchange, type Socket } from './desktop-authenticate'
export { authenticate } from './desktop-authenticate'
import { newDesktopSessionId } from './desktop-authorization'
import { serverNow } from '../../network/server-clock'
import { DesktopRelayInterrupted } from './desktop-links'
import {
  confirmDirect,
  dialFailure,
  supportsResume,
  chooseRoute,
  discoverRoutes,
  failedPeers
} from './desktop-routes'
import { bindSignaling } from './desktop-probe'
import { socketProbe } from './desktop-heartbeat'
import { desktopStats, type DesktopStats } from './desktop-stats'
import { openSealedFrame } from '../../../shared/remote-runtime/remote-runtime-sealed-frame'
import { selectDirect } from './desktop-direct'
import { dialPeer } from './desktop-peer'
import type { DesktopRoute } from '../../../shared/apimes/desktop-remote'
import type { AuthenticatedRuntimeChannelOpener } from '../../../shared/remote-runtime/control/remote-runtime-authenticated-channel'
import { RemoteRuntimeClientError } from '../../../shared/remote-runtime/remote-runtime-client-error'
import type { DesktopControl } from './desktop-control'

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
  const sessionId =
    control.correlated && control.api.authority?.enabled()
      ? newDesktopSessionId(serverNow())
      : undefined
  const key = desktopFeature('resume') ? resumeSecret() : undefined
  let session: { id: string; secret: string } | undefined
  const request = async (method: string, offerSdp?: string) => {
    control.signal.throwIfAborted()
    const frame = await exchange(
      signaling,
      c.sealText(
        JSON.stringify({
          method,
          resumeKey: method === 'addresses' ? key : undefined,
          desktopRenewV1: method === 'addresses' ? sessionId : undefined,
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
  if (sessionId && control.resumable && response.desktopRenewV1 === sessionId) {
    control.negotiate(control.api.authority, control.grant.grantId, sessionId)
    if (key && response.continuity === 1) {
      control.continuity = true
      session = { id: sessionId, secret: key }
    }
  } else if (!sessionId && key && control.resumable && response.continuity === 1) {
    control.leaseOnly()
    session = { id: leasedPathId(key, control.grant.grantId), secret: key }
  }
  if (!plan.includes('direct')) {
    control.log.lanMissed({ reason: 'lan_disabled' })
  }
  const { route, value } = await chooseRoute<{
    socket: Socket
    handshake?: Awaited<ReturnType<typeof authenticate>>
  }>(
    plan,
    {
      async direct() {
        control.stage = 'direct_handshake'
        const first = await selectDirect(
          addresses,
          control.signal,
          (s) => authenticate(control, s, caps),
          undefined,
          (miss) => control.log.lanMissed(miss)
        )
        if (!first) {
          if (!control.signal.aborted && addresses.length) {
            control.directResult?.(false)
          }
          return null
        }
        await confirmDirect(control, request)
        return first
      },
      async relay() {
        if (!control.live()) {
          throw new Error('expired')
        }
        control.stage = 'relay_selection'
        await request('relay')
        return { socket: session ? control.dataLane() : data }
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
    session,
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
    let path: DesktopPath | undefined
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
          if (path && control.denied && desktopFeature('notice')) {
            events.onDesktopNotice?.('denied')
          }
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
        if (result.session) {
          transport = result
          path = clientPath(control, result, result.session, caps, plan, stats, events, onRoute)
          return
        }
        stats.authenticated(result.route)
        transport = result
        const { selected, route, handshake } = result
        bindSignaling(control, result, events.onBinary)
        control.probeData = socketProbe(selected, () => control.stopWith('network_changed'))
        selected.onclose = (event: { code: number }) => {
          if (route === 'peer' && control.live()) {
            stats.finish(true)
            failedPeers.set(id, performance.now() + 30000)
          }
          control.dataCloseCode = event.code
          control.stopWith('data_socket_close')
        }
        selected.onmessage = (e: { data: unknown }) => {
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
        if (path) {
          const sent = path.active && path.delivery.send(body)
          if (sent === false) {
            control.log.queueFull('request')
          }
          return !!sent
        }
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
        retireRequest: (id) => path?.delivery.retire(id),
        recovering: () => !!path?.recovering,
        backlogBytes: () => path?.delivery.bytes ?? control.dataBuffered(),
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
