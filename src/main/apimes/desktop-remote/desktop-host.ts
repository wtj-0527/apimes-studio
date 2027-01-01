import { hostPath } from './desktop-host-path'
import { attachHostSocket } from './desktop-host-socket'
import { desktopFeature } from '#shared/apimes/link-path/desktop-link-features'
import { leasedPathId, validSecret } from '#shared/apimes/link-path/desktop-path'
import { sessionOffer } from './desktop-authorization'
import { describeRoutes, supportsResume } from './desktop-routes'
import { sanitizeDeviceLabel } from '../../../shared/remote-runtime/pairing/device-key-proof'
import type { DesktopApi } from './desktop-api'
import { serveProbe } from './speed-probe'
import { refillingAllowance } from '../../runtime/rpc/mobile/refilling-allowance'
import { addresses } from './desktop-addresses'
import { desktopRelays, relaySockets, desktopVideoSenders } from './desktop-video'
import { answerPeer } from '../../host/electron-peer-session'
import type { PeerSocket } from '../../../shared/apimes/p2p/peer-socket'
import type { OrcaRuntimeRpcServer } from '../../runtime/rpc/server/runtime-rpc'
import { serveSignaling } from './desktop-signaling'
import { toAuthenticatedDevice } from '../../runtime/rpc/server/pairing/device-principal'
import type { DeviceEntry } from '../../runtime/rpc/server/pairing/device-entry'
import type { DesktopControl } from './desktop-control'
import type { DesktopRoute } from '../../../shared/apimes/desktop-remote'

// A test moves about 2 MB over the relay, which has a monthly limit.
const relayTests = refillingAllowance(10, 30_000)

export type DesktopServer = Pick<
  OrcaRuntimeRpcServer,
  | 'getDeviceRegistry'
  | 'getMobileSocketWiring'
  | 'getE2EEKeypair'
  | 'getWebSocketEndpoint'
  | 'getBoundWebSocketHost'
>
export async function serveDesktop(
  control: DesktopControl,
  server: DesktopServer,
  onRoute: (route: DesktopRoute) => void,
  api: Pick<DesktopApi, 'current' | 'local' | 'save'>
) {
  const { signaling, data: firstLane } = await control.open()
  let data = firstLane
  control.stage = 'signal_hello'
  const { grant, signal, live, close } = control
  const registry = server.getDeviceRegistry(),
    wiring = server.getMobileSocketWiring(),
    key = server.getE2EEKeypair()
  if (!registry || !wiring || !key || !live() || grant.hostPublicKeyB64 !== key.publicKeyB64) {
    return close()
  }
  const deviceId = `desktop:${grant.grantId}`
  relaySockets.add(data)
  desktopRelays.set(deviceId, control.congested)
  const publicKey = Buffer.from(grant.deviceKey, 'base64url').toString('base64')
  const entry: DeviceEntry = {
    deviceId,
    scope: 'runtime',
    name: grant.name,
    pairedAt: Date.now(),
    lastSeenAt: Date.now(),
    credentialKind: 'device-key',
    devicePublicKeyB64: publicKey
  }
  let selected: DesktopRoute | undefined
  let peer: PeerSocket | undefined
  let authenticated = false
  function connected(name?: string) {
    authenticated = true
    grant.lastConnectedAt = Date.now()
    grant.lastRoute = selected ?? grant.lastRoute
    if (name) {
      grant.reportedName = sanitizeDeviceLabel(name, grant.reportedName ?? grant.name)
    }
  }
  signal.addEventListener(
    'abort',
    () => {
      desktopRelays.delete(deviceId)
      wiring.closeSockets((s) => s.device.deviceId === deviceId)
      if (authenticated && api.current() && api.local.grants.includes(grant)) {
        grant.lastConnectedAt = Date.now()
        grant.lastRoute = selected ?? grant.lastRoute
        void api.save().catch(() => {})
      }
    },
    { once: true }
  )
  const attach = (socket: PeerSocket, route: DesktopRoute) =>
    attachHostSocket(control, wiring, socket, route, {
      selected: () => selected,
      ready: () => {
        control.stage = 'active'
        control.connected(route)
        if (route === 'peer') {
          desktopRelays.delete(deviceId)
        }
        activate(route)
      }
    })
  const activate = (route: DesktopRoute) => {
    selected = route
    onRoute(route)
  }
  let continuity: ReturnType<typeof hostPath> | undefined
  let generation = 0
  let probes = new AbortController()
  signal.addEventListener('abort', () => probes.abort(), { once: true })
  const admit = () => relayTests.take(grant.grantId)
  let probe = serveProbe(probes.signal, control.probeBusy, answerPeer, { admit })
  const reset = () => {
    control.negotiate()
    generation++
    selected = undefined
    control.route = undefined
    control.resumable = false
    peer?.close()
    peer = undefined
    wiring.closeSockets((s) => s.device.deviceId === deviceId)
    probes.abort()
    probes = new AbortController()
    probe = serveProbe(probes.signal, control.probeBusy, answerPeer, { admit })
    desktopRelays.set(deviceId, control.congested)
  }
  const negotiate = (
    msg: { probe?: unknown; resume?: unknown; desktopRenewV1?: unknown; resumeKey?: unknown },
    reply: (value: string) => void
  ) => {
    if (continuity && control.leased) {
      // The device started over, and proved who it is again on this channel.
      continuity.retire()
      continuity = undefined
      control.continuity = false
      data = control.dataLane()
      relaySockets.add(data)
      reset()
    }
    const previous = continuity
    if (!previous) {
      control.resumable = supportsResume(msg)
    }
    const routes = describeRoutes(addresses(server), msg)
    const id =
      control.resumable && control.correlated && control.api.authority?.enabled()
        ? sessionOffer(msg.desktopRenewV1)
        : undefined
    if (
      previous &&
      (!previous.available() ||
        !control.mayOpen() ||
        !id ||
        id === previous.id ||
        !validSecret(msg.resumeKey))
    ) {
      return reply('null')
    }
    if (!previous) {
      control.negotiate(control.api.authority, grant.grantId, id)
    }
    if (id && desktopFeature('resume') && validSecret(msg.resumeKey)) {
      continuity = hostPath(
        control,
        wiring,
        id,
        msg.resumeKey,
        activate,
        attach,
        previous
          ? {
              retire: previous.retire,
              restore: () => {
                continuity = previous
              }
            }
          : undefined
      )
      return reply(JSON.stringify(Object.assign({}, routes, { desktopRenewV1: id, continuity: 1 })))
    }
    if (
      !previous &&
      msg.desktopRenewV1 === undefined &&
      control.resumable &&
      desktopFeature('resume') &&
      validSecret(msg.resumeKey)
    ) {
      control.leaseOnly()
      const pathId = leasedPathId(msg.resumeKey, grant.grantId)
      continuity = hostPath(control, wiring, pathId, msg.resumeKey, activate, attach)
      return reply(JSON.stringify(Object.assign({}, routes, { continuity: 1 })))
    }
    reply(JSON.stringify(id ? Object.assign({}, routes, { desktopRenewV1: id }) : routes))
  }
  serveSignaling(
    control,
    signaling,
    {
      requireV2: true,
      transportContext: { transport: 'relay', relayHostId: grant.hostId },
      serverSecretKey: key.secretKey,
      resolveAuthenticatedDevice: () => null,
      resolveAuthenticatedDeviceKey: (id) =>
        id === deviceId && control.mayOpen()
          ? { kind: 'found', device: toAuthenticatedDevice(entry), devicePublicKeyB64: publicKey }
          : { kind: 'refused' }
    },
    (replacement) => {
      if (replacement && continuity) {
        return
      }
      if (replacement) {
        reset()
      } else {
        registry.bindDesktop(entry, live, signal, connected, control.mayOpen)
      }
      control.stage = 'route_selection'
    },
    (raw, reply, sendBinary) => {
      if (!live()) {
        return close()
      }
      try {
        const msg = JSON.parse(raw)
        if (msg.method === 'addresses') {
          return negotiate(msg, reply)
        }
        if (continuity && !control.mayOpen()) {
          return reply('null')
        }
        if (continuity && msg.method !== 'probe') {
          if (msg.method === 'rediscover') {
            return reply(JSON.stringify(addresses(server)))
          }
          return continuity.handle(msg, reply)
        }
        if (selected) {
          if (msg.method === 'probe') {
            return probe(msg, reply)
          }
          return close()
        }
        if (msg.method === 'relay') {
          control.route = 'relay'
          selected = 'relay'
          attach(data, 'relay')
          peer?.close()
          desktopRelays.set(deviceId, control.congested)
          desktopVideoSenders.set(data, sendBinary)
          reply('true')
          return
        }
        if (msg.method === 'direct') {
          control.stage = 'active'
          control.connected('direct')
          selected = 'direct'
          peer?.close()
          desktopRelays.delete(deviceId)
          onRoute('direct')
          reply('true')
          return
        }
        if (
          msg.method !== 'peer' ||
          peer ||
          typeof msg.offerSdp !== 'string' ||
          msg.offerSdp.length > 65536
        ) {
          return close()
        }
        const current = generation
        void answerPeer(msg.offerSdp, (s) => {
          if (!live() || current !== generation || selected) {
            return s.close()
          }
          peer = s
          control.bindPeer(s)
          attach(s, 'peer')
        })
          .then((answer) => {
            if (live() && current === generation) {
              reply(JSON.stringify(answer))
            }
          })
          .catch(() => {
            if (live() && current === generation) {
              reply('null')
            }
          })
      } catch {
        if (continuity) {
          return control.refreshRelay()
        }
        close()
      }
    }
  )
}

export function hostGrants(api: DesktopApi, publicKey: string) {
  return api.local.grants.filter(
    (g) =>
      !g.pending &&
      !g.environmentId &&
      g.hostPublicKeyB64 === publicKey &&
      g.hostKey === api.publicKey
  )
}
