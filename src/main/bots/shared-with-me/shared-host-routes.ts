import type { DesktopRoute } from '#shared/apimes/desktop-remote'
import { DirectPlaces } from '#shared/apimes/link-path/direct-places'
import type { ShareDirect } from '#shared/apimes/link-path/share-path-client'
import { desktopLinks } from '../../apimes/desktop-remote/desktop-links'
import {
  hasP2pDiagnosticsPort,
  loadP2pDiagnosticsPort
} from '../../apimes/p2p/p2p-diagnostics-port'

const places = new DirectPlaces(4)
const routes = new Map<string, DesktopRoute>()
const listeners = new Set<(environmentId: string) => void>()

/** How messages reach a shared agent's host now; undefined while they don't. */
export const sharedHostRoute = (environmentId: string): DesktopRoute | undefined =>
  routes.get(environmentId)

export function onSharedHostRoute(listener: (environmentId: string) => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Reaches a shared agent's host without the relay where this computer has WebRTC. */
export function sharedHostDirect(environmentId: string): ShareDirect | undefined {
  if (!hasP2pDiagnosticsPort()) {
    return undefined
  }
  return {
    places,
    dial: async (...args) => {
      const port = await loadP2pDiagnosticsPort()
      if (!port?.share) {
        throw new Error('unsupported')
      }
      return port.share.dial(...args)
    },
    allowed: () => desktopLinks.allowsPeer?.() ?? true,
    onAllowed: (listener) => {
      desktopLinks.peerSwitched.add(listener)
      return () => void desktopLinks.peerSwitched.delete(listener)
    },
    onRoute: (route) => {
      if (routes.get(environmentId) === route) {
        return
      }
      if (route) {
        routes.set(environmentId, route)
      } else {
        routes.delete(environmentId)
      }
      listeners.forEach((listener) => listener(environmentId))
    }
  }
}
