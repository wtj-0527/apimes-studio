import { useMemo, useSyncExternalStore } from 'react'
import { isPairingRefused } from '../../account/computers/pairing-refused'
import { repairComputer } from '../../account/computers/repair-computer'
import { useRouteHandoff } from '../../navigation/route-handoff'
import { useRpcClientContext } from './client-context'
import type { ForceReconnect } from './rpc-client-context-contract'

/** Redials a computer, or pairs again with one that no longer takes this phone. */
export function useForceReconnect(): ForceReconnect {
  const connections = useRpcClientContext()
  const router = useRouteHandoff()
  const redial = connections.forceReconnect
  // A page can't redial, but it can pair again. It shows one computer, whichever id it is asked about.
  const pageRefused = useSyncExternalStore(
    connections.subscribeAllHosts,
    () => redial === null && isPairingRefused(connections, '')
  )
  return useMemo(() => {
    if (redial === null && !pageRefused) {
      return null
    }
    return async (hostId) => {
      if (redial === null || isPairingRefused(connections, hostId)) {
        repairComputer(router, connections, hostId)
      } else {
        await redial(hostId)
      }
    }
  }, [connections, pageRefused, redial, router])
}
