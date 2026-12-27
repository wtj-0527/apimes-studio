import { selectDirect } from './desktop-direct'
import { dialPeer } from './desktop-peer'
import { discoverRoutes } from './desktop-routes'
import { authenticate } from './desktop-authenticate'
import type { DesktopControl } from './desktop-control'
import type { DesktopStats } from './desktop-stats'
import type { DesktopRoute } from '../../../shared/apimes/desktop-remote'

// Resolves to null when the route itself could not be opened.
export async function dialCandidate(
  route: DesktopRoute,
  control: DesktopControl,
  caps: readonly string[],
  stats: ReturnType<DesktopStats['dial']>,
  request: (method: string, offerSdp?: string) => Promise<unknown>,
  patient = false
) {
  if (route === 'direct') {
    const { addresses } = discoverRoutes(await request('rediscover'))
    return selectDirect(
      addresses,
      control.signal,
      (s) => authenticate(control, s, caps),
      undefined,
      (miss) => control.log.lanMissed(miss),
      patient
    )
  }
  if (route === 'relay' && (await request('relay')) !== true) {
    throw new Error('unavailable')
  }
  const socket =
    route === 'relay' ? control.dataLane() : (await dialPeer(control, stats, request))?.socket
  if (!socket) {
    return null
  }
  try {
    return { socket, handshake: await authenticate(control, socket, caps) }
  } catch (error) {
    socket.close()
    throw error
  }
}
