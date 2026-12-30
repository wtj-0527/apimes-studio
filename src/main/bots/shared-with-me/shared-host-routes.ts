import type { DesktopRoute } from '#shared/apimes/desktop-remote'
import { DirectPlaces } from '#shared/apimes/link-path/direct-places'
import type { ShareDirect } from '#shared/apimes/link-path/share-path-client'
import { shareIdOfSharedHostEnvironment } from '#shared/workspace/identity/shared-folder-workspace-id'
import { desktopLinks } from '../../apimes/desktop-remote/desktop-links'
import {
  hasP2pDiagnosticsPort,
  loadP2pDiagnosticsPort
} from '../../apimes/p2p/p2p-diagnostics-port'
import { traceShareDirectOffered, traceShareDirectTry } from '../sharing/share-pairing-trace'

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

// Long enough to sign in on a direct route behind a slow relay; after it the lists go on the relay.
const FIRST_ROUTE_MS = 8_000
const firstRoutes = new Map<string, { settled: Promise<void>; settle: () => void }>()

/** Settles once the host's current link is on a direct route, or its first try at one is over. */
export async function sharedHostFirstRoute(environmentId: string): Promise<void> {
  const first = firstRoutes.get(environmentId)
  if (!first) {
    return
  }
  const timer = setTimeout(first.settle, FIRST_ROUTE_MS)
  await first.settled
  clearTimeout(timer)
}

/** Reaches a shared agent's host without the relay where this computer has WebRTC. */
export function sharedHostDirect(environmentId: string): ShareDirect | undefined {
  if (!hasP2pDiagnosticsPort()) {
    return undefined
  }
  const share = shareIdOfSharedHostEnvironment(environmentId) ?? ''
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
    onDialed: () => {
      firstRoutes.get(environmentId)?.settle()
      const { promise, resolve } = Promise.withResolvers<void>()
      firstRoutes.set(environmentId, { settled: promise, settle: resolve })
    },
    onOffered: (offered) => traceShareDirectOffered(share, offered),
    onTried: (tried) => {
      firstRoutes.get(environmentId)?.settle()
      traceShareDirectTry(share, tried)
    },
    onRoute: (route) => {
      if (route !== 'relay') {
        firstRoutes.get(environmentId)?.settle()
      }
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
