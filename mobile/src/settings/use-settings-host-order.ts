import { useCallback, useMemo, useState } from 'react'
import { projectHomeHostConnections } from '../home/home-host-connection-projection'
import { useCalmHomeHostStates } from '../home/use-calm-home-host-states'
import { sortHostsForDisplay } from '../host-catalog/host-catalog-selection'
import { useAppScreenFocus } from '../navigation/use-app-screen-focus'
import { useRpcClientContext } from '../transport/connection/client-context'

// Observe existing clients only. Opening settings must not dial another computer.
export function useSettingsHostOrder<T extends { id: string; lastConnected: number }>(
  hosts: readonly T[] | null
) {
  const clients = useRpcClientContext()
  const read = useCallback(() => {
    const list = hosts ?? []
    return {
      states: Object.fromEntries(
        list.map(({ id }) => [id, clients.getKnownState(id) ?? 'disconnected'])
      ),
      last: Object.fromEntries(list.map(({ id }) => [id, clients.getLastConnectedAt(id)])),
      connections: projectHomeHostConnections(
        list.map(({ id }) => ({
          hostId: id,
          path: clients.getActivePath(id),
          pendingPath: clients.getPendingPath(id),
          pairingRejected: clients.isPairingRejected(id),
          relayHostReachability: clients.getRelayHostReachability(id)
        }))
      )
    }
  }, [clients, hosts])
  const [saved, setSaved] = useState(() => ({ read, value: read() }))
  const snapshot = saved.read === read ? saved.value : read()
  useAppScreenFocus(
    useCallback(() => {
      const update = () => setSaved({ read, value: read() })
      const stops = hosts?.map(({ id }) => clients.subscribeHostState(id, update))
      update()
      return () => stops?.forEach((stop) => stop())
    }, [clients, hosts, read])
  )
  const states = useCalmHomeHostStates(snapshot.states, snapshot.last, snapshot.connections)
  return useMemo(() => sortHostsForDisplay(hosts ?? [], states), [hosts, states])
}
