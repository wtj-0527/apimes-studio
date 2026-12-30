import type { DesktopRoute } from '#shared/apimes/desktop-remote'
import { DirectPlaces } from '#shared/apimes/link-path/direct-places'
import type { ShareDirect, ShareDirectDial } from '#shared/apimes/link-path/share-path-client'
import { shareIdOfSharedHostEnvironment } from '#shared/workspace/identity/shared-folder-workspace-id'
import { desktopLinks } from '../../apimes/desktop-remote/desktop-links'
import type { MeasuredLink } from '../../apimes/desktop-remote/desktop-measurement'
import { SHARE_FILLER_LENGTH } from '../../apimes/desktop-remote/probe-transfer'
import { probeClient } from '../../apimes/desktop-remote/speed-probe'
import {
  hasP2pDiagnosticsPort,
  loadP2pDiagnosticsPort
} from '../../apimes/p2p/p2p-diagnostics-port'
import {
  traceShareDirectLeft,
  traceShareDirectOffered,
  traceShareDirectTry
} from '../sharing/share-pairing-trace'

const places = new DirectPlaces(4)
const routes = new Map<string, DesktopRoute>()
const listeners = new Set<(environmentId: string) => void>()
// Every link to a shared agent's host, by share; one whose host takes no speed tests has no probe, and
// one that hasn't told yet is busy.
const measured = new Map<string, MeasuredLink>()
desktopLinks.sharedHost = (shareId) => measured.get(shareId)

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

// Past the 20 seconds a try waits for the relay, and the moment it takes to move.
const RELAY_WAIT_MS = 25_000
const relayWaits = new Map<string, { over: Promise<void>; end: () => void }>()

function waitForRelay(environmentId: string): void {
  relayWaits.get(environmentId)?.end()
  const { promise, resolve } = Promise.withResolvers<void>()
  const wait = {
    over: promise,
    end: () => {
      clearTimeout(timer)
      if (relayWaits.get(environmentId) === wait) {
        relayWaits.delete(environmentId)
      }
      resolve()
    }
  }
  const timer = setTimeout(wait.end, RELAY_WAIT_MS)
  relayWaits.set(environmentId, wait)
}

/**
 * Settles when a long list may go to the host: its link is on a direct route or its first try at one is
 * over, and no try waits for the relay to catch up, which the list would hold up.
 */
export async function sharedHostListTurn(environmentId: string): Promise<void> {
  const first = firstRoutes.get(environmentId)
  if (first) {
    const timer = setTimeout(first.settle, FIRST_ROUTE_MS)
    await first.settled
    clearTimeout(timer)
  }
  await relayWaits.get(environmentId)?.over
}

const dialShare: ShareDirectDial = async (...args) => {
  const port = await loadP2pDiagnosticsPort()
  if (!port?.share) {
    throw new Error('unsupported')
  }
  return port.share.dial(...args)
}

/** Reaches a shared agent's host without the relay where this computer has WebRTC. */
export function sharedHostDirect(environmentId: string): ShareDirect | undefined {
  if (!hasP2pDiagnosticsPort()) {
    return undefined
  }
  const share = shareIdOfSharedHostEnvironment(environmentId) ?? ''
  let untold: MeasuredLink | undefined
  return {
    places,
    dial: dialShare,
    allowed: () => desktopLinks.allowsPeer?.() ?? true,
    onAllowed: (listener) => {
      desktopLinks.peerSwitched.add(listener)
      return () => void desktopLinks.peerSwitched.delete(listener)
    },
    onRelayWait: () => waitForRelay(environmentId),
    onLeft: (reason, heldMs) => traceShareDirectLeft(share, reason, heldMs),
    onTests: ({ signal, send }, supported) => {
      const probe = probeClient(send, (negotiate, ends) => dialShare(negotiate, ends, () => {}), {
        relayLength: SHARE_FILLER_LENGTH,
        counted: true
      })
      const link = {
        live: () => !signal.aborted,
        signal,
        probe: supported ? probe.run : undefined
      }
      measured.set(share, link)
      signal.addEventListener('abort', () => {
        if (measured.get(share) === link) {
          measured.delete(share)
        }
      })
      return supported ? probe.receive : undefined
    },
    onDialed: () => {
      untold = {
        live: () => true,
        signal: new AbortController().signal,
        probe: async () => 'busy'
      }
      measured.set(share, untold)
      relayWaits.get(environmentId)?.end()
      firstRoutes.get(environmentId)?.settle()
      const { promise, resolve } = Promise.withResolvers<void>()
      firstRoutes.set(environmentId, { settled: promise, settle: resolve })
    },
    onOffered: (offered) => traceShareDirectOffered(share, offered),
    onTried: (tried) => {
      relayWaits.get(environmentId)?.end()
      firstRoutes.get(environmentId)?.settle()
      traceShareDirectTry(share, tried)
    },
    onRoute: (route) => {
      if (route !== 'relay') {
        firstRoutes.get(environmentId)?.settle()
      }
      if (!route && untold && measured.get(share) === untold) {
        measured.delete(share)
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
