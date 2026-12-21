import { useMemo, useSyncExternalStore } from 'react'
import { recomputeOn } from '../hooks/recompute-on'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import { onRoutesChanged, routeSettings } from '../transport/connection/route-settings'
import { resolveHomeHostConnectionState } from '../transport/hosts/home-host-auto-connect'
import { currentPath, pairingKey, type NetworkStatus } from './home-network'
import type { MobileHomeData } from './use-mobile-home-data'

export type HomeHostRoute = {
  id: string
  name: string
  /** This pairing's key, so a re-pair never inherits the old pairing's P2P test. */
  key: string
  status: NetworkStatus
  /** Set while connected, for P2P tests. */
  client: RpcClient | null
}

/** Every paired computer's current route, in Home's computer order. */
export function useHomeHostRoutes(
  data: Pick<
    MobileHomeData,
    'sortedHostCatalog' | 'allClients' | 'autoConnectHostIds' | 'hostStates'
  >
): readonly HomeHostRoute[] {
  const { sortedHostCatalog, allClients, autoConnectHostIds, hostStates } = data
  // The route a computer takes changes when the allowed routes do.
  const prefs = useSyncExternalStore(onRoutesChanged, routeSettings)
  return useMemo(
    () =>
      recomputeOn([prefs], () => {
        const clients = new Map(allClients.map((entry) => [entry.hostId, entry]))
        return sortedHostCatalog.map((host): HomeHostRoute => {
          const entry = clients.get(host.id)
          const state = resolveHomeHostConnectionState(
            host.id,
            entry?.state ?? hostStates[host.id],
            autoConnectHostIds
          )
          const status: NetworkStatus =
            host.credentialStatus === 'missing' || entry?.pairingRejected
              ? 'auth'
              : host.credentialStatus !== 'ready'
                ? 'unknown'
                : currentPath(state, entry?.client.getActivePath?.())
          return {
            id: host.id,
            name: host.name,
            key: pairingKey(host),
            status,
            client:
              entry?.state === 'connected' &&
              host.credentialStatus === 'ready' &&
              !entry.pairingRejected
                ? entry.client
                : null
          }
        })
      }),
    [sortedHostCatalog, allClients, autoConnectHostIds, hostStates, prefs]
  )
}
