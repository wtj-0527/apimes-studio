import { pathSignaling } from './desktop-path-signaling'
import { CandidateCooldown, verifyCandidate, waitForGap } from './desktop-candidate'
import { DesktopPath, type Carrier } from '#shared/apimes/link-path/desktop-path'
import { socketCarrier } from '#shared/apimes/link-path/desktop-carrier'
import { DesktopDelivery } from '#shared/apimes/link-path/desktop-delivery'
import { authenticate, type Socket } from './desktop-authenticate'
import { dialCandidate } from './desktop-candidate-dial'
import { desktopFeature } from '#shared/apimes/link-path/desktop-link-features'
import { createDesktopRetry } from './desktop-retry'
import { openSealedFrame } from '../../../shared/remote-runtime/remote-runtime-sealed-frame'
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
  let candidate: { socket: Socket; route: DesktopRoute } | undefined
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
    () => control.stopWith('delivery_failed')
  )
  const buffered = new WeakMap<Carrier, () => number>()
  const path: DesktopPath = new DesktopPath('device', session.id, session.secret, delivery, {
    online: () => control.online,
    live,
    expire: (reason) => {
      notice?.('unknown')
      control.stopWith(reason)
    },
    suspect: () => retry.request(false, true),
    recovered: () => retry.recovered(),
    lost: (reason, silentMs) => {
      control.log.pathLost(reason, silentMs)
      cooldown.leave(!['paused', 'route_disabled', 'network_changed'].includes(reason))
      if (control.leased && !control.paired) {
        return control.stopWith(reason)
      }
      brief = setTimeout(() => notice?.('restoring'), 2000)
      waiting = setTimeout(() => notice?.('waiting'), 15000)
      retry.plan()
    },
    active: (carrier, reason) => {
      control.dataBuffered = buffered.get(carrier) ?? (() => 0)
      cooldown.use(carrier.route, reason === 'route_silent')
      retry.connected()
      clearNotice()
      control.connected(carrier.route, reason)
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
    const carrier = socketCarrier(
      route,
      h.transcriptHashB64() ?? '',
      socket,
      (value) => socket.send(h.channel.sealText(value)),
      control.full
    )
    buffered.set(carrier, () => socket.bufferedAmount)
    socket.onmessage = (event: { data: unknown }) => {
      const { data } = event
      // The host may compress a long text into a binary frame.
      const known = typeof data === 'string' || data instanceof Uint8Array
      const opened = known ? openSealedFrame(h, data) : undefined
      if (opened?.kind !== 'text') {
        return path.drop(carrier)
      }
      if (path.active === carrier) {
        events.onAnswer()
      }
      path.receive(carrier, opened.text)
    }
    socket.onclose = () => path.drop(carrier)
    path.propose(carrier)
  }
  async function recover(force: boolean, upgrade: boolean, suspect = false) {
    if (signal.aborted || (!force && path.active)) {
      return
    }
    if (!control.online || !control.paired || dialing || path.busy) {
      retry.plan()
      return
    }
    // A suspected route is replaced only while it stays silent.
    const needed = () => !suspect || !path.active || path.suspected
    if (!needed()) {
      return retry.plan()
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
        const current = () =>
          generation === sequence && control.online && allowed.includes(route) && needed()
        candidate = { socket, route }
        try {
          if ((upgrade || suspect) && path.active) {
            await verifyCandidate(socket, h, signal, current, suspect ? 1 : 3)
          }
          if (upgrade && path.active) {
            await waitForGap(() => !!path.active && path.delivery.transferring, signal)
          }
          if (!current()) {
            throw new Error('stale_candidate')
          }
          offer(socket, route, h)
        } catch (error) {
          socket.close()
          throw error
        } finally {
          candidate = undefined
        }
      }
      for (const route of cooldown.routes(allowed, path.active?.route, upgrade, retry.settling)) {
        if (!control.online || generation !== sequence || !needed()) {
          return
        }
        if (path.active?.route === route) {
          continue
        }
        try {
          const value = await dialCandidate(route, control, caps, stats, request, !!path.active)
          if (!value) {
            cooldown.fail(route)
            continue
          }
          await promote(value.socket, route, value.handshake)
          return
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
    (...args) => void recover(...args)
  )
  control.continuity = true
  control.carrying = () => !!path.active
  control.onDataLost = () => {
    sequence++
    channel?.close()
    channel = undefined
    if (path.active && path.active.route !== 'relay') {
      notice?.('control')
    }
    if (path.active?.route === 'relay') {
      path.drop(path.active, 'relay_lost')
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
  control.onOnline = () => retry.plan()
  control.onPause = () => {
    sequence++
    path.pause()
  }
  control.probeData = () => path.heartbeat.probe()
  control.onNetwork = () => {
    retry.moved()
    cooldown.releaseLan()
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
    if (candidate && !allowed.includes(candidate.route)) {
      candidate.socket.close()
    }
    cooldown.clear()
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
