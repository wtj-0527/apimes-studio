import { DesktopPath, type Carrier } from './desktop-path'
import { DesktopDelivery } from './desktop-delivery'
import { authenticate, exchange, type Socket } from './desktop-authenticate'
import { selectDirect } from './desktop-direct'
import { dialPeer } from './desktop-peer'
import { discoverRoutes } from './desktop-routes'
import { desktopFeature } from './desktop-link-features'
import type { DesktopStats } from './desktop-stats'
import type { DesktopControl } from './desktop-control'
import type { DesktopRoute } from '../../../shared/apimes/desktop-remote'
import type { AuthenticatedRuntimeChannelEvents } from '../../../shared/remote-runtime/control/remote-runtime-authenticated-channel'
import type { PeerSocket } from '../../../shared/apimes/p2p/peer-socket'
type Handshake = Awaited<ReturnType<typeof authenticate>>
type Initial = {
  selected: Socket
  handshake: Handshake
  signaling: PeerSocket
  signalHandshake: Handshake
  route: DesktopRoute
}
export function clientPath(
  control: DesktopControl,
  initial: Initial,
  session: { id: string; secret: string },
  caps: readonly string[],
  plan: DesktopRoute[],
  stats: ReturnType<DesktopStats['dial']>,
  events: AuthenticatedRuntimeChannelEvents,
  onRoute: (route: DesktopRoute) => void
) {
  const { signal, live, close } = control
  const { signaling } = initial
  let channel: Handshake | undefined = initial.signalHandshake
  let dialing = false
  let ready = false
  let timer: NodeJS.Timeout | undefined
  let sequence = 0
  let allowed = plan
  let last = performance.now()
  let brief: NodeJS.Timeout | undefined
  let waiting: NodeJS.Timeout | undefined
  const notice = desktopFeature('notice') ? events.onDesktopNotice : undefined
  function clearNotice() {
    clearTimeout(brief)
    clearTimeout(waiting)
    notice?.(control.paired ? undefined : 'control')
  }

  const delivery = new DesktopDelivery(
    'device',
    (body) => {
      if (typeof body === 'string') {
        events.onText(body)
      } else {
        events.onBinary(body)
      }
    },
    close
  )
  const path: DesktopPath = new DesktopPath('device', session.id, session.secret, delivery, {
    online: () => control.online,
    live,
    expire: () => {
      notice?.('unknown')
      close()
    },
    suspect: () => schedule(true),
    lost: () => {
      brief = setTimeout(() => notice?.('restoring'), 2000)
      waiting = setTimeout(() => notice?.('waiting'), 15000)
      schedule(false)
    },
    active: (carrier) => {
      clearNotice()
      control.connected(carrier.route)
      control.stage = 'active'
      last = performance.now()
      stats.authenticated(carrier.route)
      onRoute(carrier.route)
      events.onAnswer()
      if (!ready) {
        ready = true
        events.onAuthenticated()
      }
    }
  })
  function offer(socket: Socket, route: DesktopRoute, h: Handshake) {
    if (!allowed.includes(route) || !control.online || socket.readyState !== 1) {
      socket.close()
      throw new Error('unavailable')
    }
    const carrier: Carrier = {
      route,
      transcript: h.transcriptHashB64() ?? '',
      send: (value) => socket.send(h.channel.sealText(value)),
      busy: () => socket.bufferedAmount > 65536 || (route === 'relay' && control.congested()),
      close: () => socket.close()
    }
    socket.onmessage = (event) => {
      const message = typeof event.data === 'string' && h.channel.openText(event.data)
      if (!message) {
        return path.drop(carrier)
      }
      if (path.active === carrier) {
        events.onAnswer()
      }
      path.receive(carrier, message)
    }
    socket.onclose = () => path.drop(carrier)
    path.propose(carrier)
  }
  function schedule(force: boolean) {
    if (signal.aborted) {
      return
    }
    clearTimeout(timer)
    timer = setTimeout(() => void recover(force), force ? 0 : 250)
  }
  async function recover(force: boolean) {
    if (signal.aborted || dialing || path.busy || !control.online || (!force && path.active)) {
      return
    }
    dialing = true
    const generation = sequence
    try {
      const request = async (method: string, offerSdp?: string) => {
        if (!channel || !control.paired || generation !== sequence) {
          throw new Error('signaling')
        }
        const { channel: c } = channel
        const response = await exchange(signaling, c.sealText(JSON.stringify({ method, offerSdp })))
        if (generation !== sequence) {
          throw new Error('stale')
        }
        return JSON.parse(c.openText(response) ?? 'null')
      }
      for (const route of allowed) {
        if (!control.online || generation !== sequence) {
          return
        }
        if (path.active?.route === route) {
          continue
        }
        try {
          if (route === 'direct') {
            const { addresses } = discoverRoutes(await request('rediscover'))
            const value = await selectDirect(addresses, signal, (s) =>
              authenticate(control, s, caps)
            )
            if (!value) {
              continue
            }
            offer(value.socket, route, value.handshake)
            return
          }
          let socket: Socket
          if (route === 'peer') {
            const peer = await dialPeer(control, stats, request)
            if (!peer) {
              continue
            }
            socket = peer.socket
          } else {
            if ((await request('relay')) !== true) {
              continue
            }
            socket = control.dataLane()
          }
          try {
            offer(socket, route, await authenticate(control, socket, caps))
            return
          } catch {
            socket.close()
          }
        } catch {
          continue
        }
      }
    } finally {
      dialing = false
    }
  }
  control.continuity = true
  control.onDataLost = () => {
    sequence++
    channel = undefined
    if (path.active && path.active.route !== 'relay') {
      notice?.('control')
    }
    if (path.active?.route === 'relay') {
      path.drop(path.active)
    }
  }
  control.onPaired = () => {
    const generation = sequence
    void authenticate(control, signaling, [], true)
      .then((next) => {
        if (generation === sequence) {
          channel = next
          if (path.active) {
            notice?.()
          }
          schedule(false)
        }
      })
      .catch(() => {
        if (generation === sequence) {
          control.refreshRelay()
        }
      })
  }
  control.onPause = () => {
    sequence++
    path.pause()
  }
  control.onNetwork = () => schedule(false)
  control.migrate = (routes, force) => {
    sequence++
    allowed = routes
    if (path.active && !allowed.includes(path.active.route)) {
      path.drop(path.active)
    }
    if (force || !path.active) {
      schedule(true)
    }
  }
  const monitor = setInterval(() => {
    if (ready && !path.active) {
      schedule(false)
    } else if (
      path.active &&
      desktopFeature('migration') &&
      performance.now() - last >= 60000 &&
      path.active.route !== allowed[0]
    ) {
      last = performance.now()
      schedule(true)
    }
  }, 1000)
  signal.addEventListener(
    'abort',
    () => {
      clearTimeout(timer)
      clearInterval(monitor)
      clearTimeout(brief)
      clearTimeout(waiting)
      path.close()
    },
    { once: true }
  )
  void control.approved
    ?.then((ok) => {
      if (ok) {
        offer(initial.selected, initial.route, initial.handshake)
      }
    })
    .catch(close)
  return path
}
