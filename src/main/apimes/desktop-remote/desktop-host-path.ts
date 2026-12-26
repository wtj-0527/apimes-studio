import { deliverDesktopReply } from './desktop-reply'
import { DesktopPath, type Carrier } from './desktop-path'
import { DesktopDelivery } from './desktop-delivery'
import type { MobileSocketWiring } from '../../runtime/rpc/mobile/mobile-socket-wiring'
import type { Runtime } from '../../runtime/rpc/mobile/desktop-runtime-channel'
import type { DesktopRoute } from '../../../shared/apimes/desktop-remote'
import type { DesktopControl } from './desktop-control'
import type { PeerSocket } from '../../../shared/apimes/p2p/peer-socket'
import { desktopRelays } from './desktop-video'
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
      runtime.text(
        body,
        (value) => {
          if (live() && !deliverDesktopReply(delivery, value)) {
            control.stopWith('result_overflow')
          }
        },
        (bytes, options) => {
          if (!live()) {
            return false
          }
          if (options?.dropWhenBacklogged && (delivery.congested || !path.active)) {
            return 'backlogged'
          }
          return delivery.send(bytes)
        }
      )
    },
    close
  )
  const buffered = new WeakMap<Carrier, () => number>()
  const path: DesktopPath = new DesktopPath('host', id, secret, delivery, {
    live,
    online: () => control.online,
    expire: close,
    suspect: () => {},
    lost: () => {},
    active: (carrier) => {
      control.dataBuffered = buffered.get(carrier) ?? (() => 0)
      runtime = contexts.get(carrier)
      runtime?.activate()
      control.connected(carrier.route)
      control.stage = 'active'
      if (carrier.route === 'relay') {
        desktopRelays.set(deviceId, control.congested)
      } else {
        desktopRelays.delete(deviceId)
      }
      activate(carrier.route)
    }
  })
  control.continuity = true
  const bind = () => {
    control.onPause = () => path.pause()
    control.onDataLost = () => {
      if (path.active?.route === 'relay') {
        path.drop(path.active)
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
      const carrier: Carrier = {
        route,
        transcript: socket.transcriptHashB64 ?? '',
        send: (value) => {
          if (!write || ws.readyState !== 1) {
            throw new Error('closed')
          }
          write(value)
        },
        busy: () => ws.bufferedAmount > 65536 || (route === 'relay' && control.congested()),
        close: () => ws.close()
      }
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
