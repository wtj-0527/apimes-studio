import { displayRoute } from '../../transport/connection/peer-lan'
import { useCallback, useSyncExternalStore } from 'react'
import { currentPath, type NetworkStatus } from '../../transport/connection/connection-route-status'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'

/** The route a computer's connection takes now; follows both reconnects and route switches. */
export function useHostRouteStatus(client: RpcClient | null): NetworkStatus {
  const subscribe = useCallback(
    (listener: () => void) => {
      const stopState = client?.onStateChange(() => listener())
      const stopPath = client?.onConnectionPathChange?.(listener)
      return () => {
        stopState?.()
        stopPath?.()
      }
    },
    [client]
  )
  const read = useCallback((): NetworkStatus => {
    if (!client) {
      return 'unknown'
    }
    try {
      return currentPath(client.getState(), displayRoute(client))
    } catch {
      // A page client read before the shell primed it knows no route yet.
      return 'unknown'
    }
  }, [client])
  return useSyncExternalStore(subscribe, read)
}
