import { desktopReplies } from '#shared/apimes/link-path/desktop-reply'
import { DesktopPath, type Carrier } from '#shared/apimes/link-path/desktop-path'
import { socketCarrier } from '#shared/apimes/link-path/desktop-carrier'
import { DesktopDelivery } from '#shared/apimes/link-path/desktop-delivery'
import type { MobileSocketWiring } from '../../runtime/rpc/mobile/mobile-socket-wiring'
import type { Runtime } from '../../runtime/rpc/mobile/desktop-runtime-channel'
import type { DesktopRoute } from '../../../shared/apimes/desktop-remote'
import type { DesktopControl } from './desktop-control'
import type { PeerSocket } from '../../../shared/apimes/p2p/peer-socket'
import { desktopRelays, relaySockets } from './desktop-video'
import { answerPeer } from '../../host/electron-peer-session'

export function hostPath(
  control: DesktopControl,
  wiring: MobileSocketWiring,
  id: string,
  secret: string,
  activate: (r: DesktopRoute) => void,
  attach: (s: PeerSocket, r: DesktopRoute) => void,
  previous?: { retire: () => void; restore: () => void }
) {
  const lifetime = new AbortController()
  const signal = AbortSignal.any([lifetime.signal, control.signal])
  const retire = () => lifetime.abort()
  const live = () => !signal.aborted && control.live()
  const close = () => {
    if (!signal.aborted) {
      control.close()
    }
  }
  const end = (reason: string) => {
    if (!signal.aborted) {
      control.stopWith(reason)
    }
  }
  let approved: Promise<boolean> | undefined
  let committed = !previous
  const timeout = previous
    ? setTimeout(() => {
        if (!committed) {
          retire()
        }
      }, 30000)
    : undefined
  signal.addEventListener(
    'abort',
    () => {
      clearTimeout(timeout)
      if (!committed && !control.signal.aborted) {
        previous?.restore()
      }
    },
    { once: true }
  )
  const deviceId = `desktop:${control.grant.grantId}`
  let runtime: Runtime | undefined
  const routes = new WeakMap<object, DesktopRoute>()
  const contexts = new WeakMap<Carrier, Runtime>()
  const delivery: DesktopDelivery = new DesktopDelivery(
    'host',
    (body) => {
      if (!runtime || !live()) {
        return close()
      }
      if (typeof body !== 'string') {
        return runtime.binary(body)
      }
      const replies = desktopReplies(
        delivery,
        body,
        () => control.stopWith('result_overflow'),
        (kind) => control.log.queueFull(kind)
      )
      runtime.text(
        body,
        (value) => {
          if (live()) {
            replies.text(value)
          }
        },
        (bytes, options) => {
          if (!live()) {
            return false
          }
          if (options?.dropWhenBacklogged && (delivery.congested || !path.active)) {
            return 'backlogged'
          }
          return replies.binary(bytes)
        }
      )
    },
    () => end('delivery_failed')
  )
  const buffered = new WeakMap<Carrier, () => number>()
  const path: DesktopPath = new DesktopPath('host', id, secret, delivery, {
    live,
    online: () => control.online,
    expire: end,
    suspect: () => {},
    lost: (reason, silentMs) => {
      control.log.pathLost(reason, silentMs)
      if (control.leased && !control.paired) {
        end(reason)
      }
    },
    active: (carrier, reason) => {
      control.dataBuffered = buffered.get(carrier) ?? (() => 0)
      runtime = contexts.get(carrier)
      runtime?.activate()
      control.connected(carrier.route, reason)
      control.stage = 'active'
      if (carrier.route === 'relay') {
        desktopRelays.set(deviceId, control.congested)
      } else {
        desktopRelays.delete(deviceId)
      }
      // Requests keep one logical socket, so what the relay may not carry follows the route.
      if (runtime) {
        relaySockets[carrier.route === 'relay' ? 'add' : 'delete'](runtime.socket)
      }
      activate(carrier.route)
    }
  })
  control.continuity = true
  const bind = () => {
    control.carrying = () => !!path.active
    control.onPause = () => path.pause()
    control.probeData = () => path.heartbeat.probe()
    control.onDataLost = () => {
      if (path.active?.route === 'relay') {
        path.drop(path.active, 'relay_lost')
      }
    }
  }
  if (!previous) {
    bind()
  }
  signal.addEventListener('abort', () => path.close(), { once: true })
  wiring.desktop.bind(
    deviceId,
    signal,
    (socket, context) => {
      const { ws } = socket
      const route = routes.get(ws) ?? 'direct'
      if (!approved) {
        if (previous) {
          approved = control.replace(id, previous.retire, signal).then((ok) => {
            if (ok) {
              committed = true
              previous = undefined
              clearTimeout(timeout)
              bind()
            } else {
              retire()
            }
            return ok
          })
        } else {
          control.connected(route)
          approved = control.approved
        }
      }
      let authorized = false
      let write: ((s: string) => void) | undefined
      const carrier = socketCarrier(
        route,
        socket.transcriptHashB64 ?? '',
        ws,
        (value) => write!(value),
        control.full
      )
      buffered.set(carrier, () => ws.bufferedAmount)
      contexts.set(carrier, context)
      const timer = setTimeout(() => {
        if (path.active !== carrier) {
          ws.close()
        }
      }, 30000)
      return {
        text: (value, reply) => {
          if (!live()) {
            return ws.close()
          }
          if (!write) {
            write = reply
            void approved?.then((ok) => {
              if (ok && live() && ws.readyState === 1) {
                authorized = true
                path.receive(carrier, value)
              } else {
                ws.close()
              }
            })
            return
          }
          if (!authorized) {
            return ws.close()
          }
          path.receive(carrier, value)
        },
        close: () => {
          clearTimeout(timer)
          path.drop(carrier)
        }
      }
    },
    close
  )
  function add(socket: PeerSocket, route: DesktopRoute) {
    routes.set(socket, route)
    attach(socket, route)
  }
  const handle = pathRequests(control, path, add)
  return { handle, retire, id, available: () => committed && live() }
}
function pathRequests(
  control: DesktopControl,
  path: DesktopPath,
  add: (socket: PeerSocket, route: DesktopRoute) => void
) {
  let pending = false
  return (msg: { method: string; offerSdp?: string }, reply: (s: string) => void) => {
    if (!control.mayOpen() || pending || path.busy) {
      return reply('null')
    }
    if (msg.method === 'direct') {
      return reply('true')
    }
    if (msg.method === 'relay' && path.active?.route !== 'relay') {
      add(control.dataLane(), 'relay')
      return reply('true')
    }
    if (msg.method === 'peer' && typeof msg.offerSdp === 'string' && msg.offerSdp.length <= 65536) {
      pending = true
      void answerPeer(
        msg.offerSdp,
        (s) => {
          if (!control.mayOpen()) {
            return s.close()
          }
          control.bindPeer(s)
          add(s, 'peer')
        },
        undefined,
        undefined,
        true
      )
        .then((answer) => reply(JSON.stringify(answer)))
        .catch(() => reply('null'))
        .finally(() => {
          pending = false
        })
      return
    }
    reply('null')
  }
}
