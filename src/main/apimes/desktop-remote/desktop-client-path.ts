import { pathSignaling } from './desktop-path-signaling'
import { CandidateCooldown, verifyCandidate } from './desktop-candidate'
import { DesktopPath, type Carrier } from './desktop-path'
import { DesktopDelivery } from './desktop-delivery'
import { authenticate, type Socket } from './desktop-authenticate'
import { selectDirect } from './desktop-direct'
import { dialPeer } from './desktop-peer'
import { discoverRoutes } from './desktop-routes'
import { desktopFeature } from './desktop-link-features'
import { createDesktopRetry } from './desktop-retry'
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
  let channel: ReturnType<typeof pathSignaling> | undefined = pathSignaling(
    control,
    signaling,
    initial.signalHandshake
  )
  let dialing = false
  let ready = false
  let sequence = 0
  const cooldown = new CandidateCooldown()
  let allowed = control.preferredRoutes ?? plan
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
  const buffered = new WeakMap<Carrier, () => number>()
  const path: DesktopPath = new DesktopPath('device', session.id, session.secret, delivery, {
    online: () => control.online,
    live,
    expire: () => {
      notice?.('unknown')
      close()
    },
    suspect: () => retry.request(false),
    lost: () => {
      brief = setTimeout(() => notice?.('restoring'), 2000)
      waiting = setTimeout(() => notice?.('waiting'), 15000)
      retry.plan()
    },
    active: (carrier) => {
      control.dataBuffered = buffered.get(carrier) ?? (() => 0)
      cooldown.reset(carrier.route)
      retry.connected()
      clearNotice()
      control.connected(carrier.route)
      control.stage = 'active'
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
    buffered.set(carrier, () => socket.bufferedAmount)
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
  async function recover(force: boolean, upgrade: boolean) {
    if (signal.aborted || !control.online || !control.paired || (!force && path.active)) {
      return
    }
    if (dialing || path.busy) {
      retry.plan()
      return
    }
    dialing = true
    const generation = sequence
    try {
      const request = async (method: string, offerSdp?: string) => {
        if (!channel || !control.paired || generation !== sequence) {
          throw new Error('signaling')
        }
        const response = await channel.request(method, offerSdp)
        if (generation !== sequence) {
          throw new Error('stale')
        }
        return response
      }
      async function promote(socket: Socket, route: DesktopRoute, h: Handshake) {
        const current = () => generation === sequence && control.online && allowed.includes(route)
        try {
          if (upgrade && path.active) {
            await verifyCandidate(socket, h, signal, current)
          }
          if (!current()) {
            throw new Error('stale_candidate')
          }
          offer(socket, route, h)
        } catch (error) {
          socket.close()
          throw error
        }
      }
      for (const route of cooldown.routes(allowed, path.active?.route, upgrade)) {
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
              cooldown.fail(route)
              continue
            }
            await promote(value.socket, route, value.handshake)
            return
          }
          let socket: Socket
          if (route === 'peer') {
            const peer = await dialPeer(control, stats, request)
            if (!peer) {
              cooldown.fail(route)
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
            await promote(socket, route, await authenticate(control, socket, caps))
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
      retry.finished(upgrade)
    }
  }
  const retry = createDesktopRetry(
    signal,
    () => ({
      online: control.online,
      paired: control.paired,
      dialing,
      busy: path.busy,
      active: path.active?.route,
      preferred: allowed[0],
      migration: desktopFeature('migration')
    }),
    (force, upgrade) => void recover(force, upgrade)
  )
  control.continuity = true
  control.onDataLost = () => {
    sequence++
    channel?.close()
    channel = undefined
    if (path.active && path.active.route !== 'relay') {
      notice?.('control')
    }
    if (path.active?.route === 'relay') {
      path.drop(path.active)
    }
  }
  control.onPaired = () => {
    retry.wake()
    const epoch = control.pairEpoch
    void authenticate(control, signaling, [], true)
      .then((next) => {
        if (epoch === control.pairEpoch && control.paired && !signal.aborted) {
          channel = pathSignaling(control, signaling, next)
          if (path.active) {
            notice?.()
          }
          if (path.active) {
            retry.plan()
          } else {
            retry.request(false)
          }
        }
      })
      .catch(() => {
        if (epoch === control.pairEpoch && control.paired && !signal.aborted) {
          control.refreshRelay()
        }
      })
  }
  control.onPause = () => {
    sequence++
    path.pause()
  }
  control.onNetwork = () => {
    retry.wake()
    if (path.active && desktopFeature('migration') && path.active.route !== allowed[0]) {
      retry.request(true)
    } else {
      retry.plan()
    }
  }
  control.migrate = (routes, force) => {
    retry.wake()
    sequence++
    allowed = routes
    path.restrict(allowed)
    for (const r of routes) {
      cooldown.reset(r)
    }
    if (force || !path.active) {
      retry.request(false)
    } else {
      retry.plan()
    }
  }
  signal.addEventListener(
    'abort',
    () => {
      retry.clear()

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
