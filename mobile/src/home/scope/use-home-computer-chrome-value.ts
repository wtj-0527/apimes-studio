import { replaceEqualDeep } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import type { ListedComputer } from '../../../../src/shared/connector-computer-contract'
import { computersToConnect } from '../../account/computers/computers-to-connect'
import type { HostCatalogEntry } from '../../host-catalog/host-profile'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import type { ConnectionState } from '../../transport/connection/connection-state'
import {
  classifyHomeHostConnection,
  homeHostDotState,
  pairingCredentialVerdict
} from '../home-host-connection-projection'
import { useHomeHostRoutes, type HomeHostRoute } from '../use-home-host-routes'
import type { MobileHomeData } from '../use-mobile-home-data'
import { useHomeComputerScope } from './home-computer-scope'
import type { HomeComputerChromeValue } from './HomeComputerChrome'

/** What every Home tab's bar and computer strip read: the computers, their routes and the scope. */
export function useHomeComputerChromeValue(
  data: MobileHomeData,
  onHostActions: (host: HostCatalogEntry) => void,
  account: {
    computers: readonly ListedComputer[]
    onConnect: (computer: ListedComputer) => void
  }
): { chrome: HomeComputerChromeValue; routes: readonly HomeHostRoute[] } {
  const pairedHostIds = useMemo(() => data.hostCatalog.map((host) => host.id), [data.hostCatalog])
  const picked = useHomeComputerScope({
    pairedHostIds,
    catalogAuthoritative: data.hostCatalogAuthoritative
  })
  const t = useMobileTranslation()
  const { sortedHostCatalog, autoConnectHostIds, hostAttempts } = data
  const { hostConnections, hostLastConnected, hostStates } = data
  // The rows' own verdicts, so the bar, the chips and the rows never disagree.
  const latestDots = useMemo(
    (): Record<string, ConnectionState> =>
      Object.fromEntries(
        sortedHostCatalog.map((host) => {
          const inputs = {
            autoConnectHostIds,
            hostAttempts,
            hostConnections,
            hostLastConnected,
            hostStates
          }
          const { state, verdict } = classifyHomeHostConnection(host, inputs, t)
          const shown = pairingCredentialVerdict(host.credentialStatus, t) ?? verdict
          return [host.id, homeHostDotState(state, shown)]
        })
      ),
    [
      sortedHostCatalog,
      autoConnectHostIds,
      hostAttempts,
      hostConnections,
      hostLastConnected,
      hostStates,
      t
    ]
  )
  // A retry that changes no dot keeps the value every Home tab reads.
  const [shownDots, setShownDots] = useState(latestDots)
  const dotStates = replaceEqualDeep(shownDots, latestDots)
  if (dotStates !== shownDots) {
    setShownDots(dotStates)
  }
  const hostRoutes = useHomeHostRoutes(data)
  // Between Relay redials the client reads disconnected while its row still says connecting.
  const routes = useMemo(
    () =>
      hostRoutes.map((route) =>
        route.status === 'offline' && dotStates[route.id] === 'connecting'
          ? { ...route, status: 'connecting' as const }
          : route
      ),
    [hostRoutes, dotStates]
  )
  const { computers, onConnect } = account
  // Before the phone's own list is read, a computer it already has would look new.
  const { toConnect, replaced } = useMemo(
    () =>
      computersToConnect(
        data.hostCatalogAuthoritative ? computers : [],
        data.hostCatalog,
        (id) => dotStates[id] === 'connected'
      ),
    [computers, data.hostCatalog, data.hostCatalogAuthoritative, dotStates]
  )
  const hosts = useMemo(
    () =>
      replaced.size
        ? data.sortedHostCatalog.filter(({ id }) => !replaced.has(id))
        : data.sortedHostCatalog,
    [data.sortedHostCatalog, replaced]
  )
  // The old entry isn't shown, so Home can't stay on it.
  const scope = useMemo(
    () => (picked.hostId && replaced.has(picked.hostId) ? { ...picked, hostId: null } : picked),
    [picked, replaced]
  )
  const chrome = useMemo(
    (): HomeComputerChromeValue => ({
      hosts,
      dotStates,
      routes: Object.fromEntries(routes.map((route) => [route.id, route.status])),
      needsYouByHost: data.needsYouByHost,
      scope,
      onHostActions,
      toConnect,
      onConnect
    }),
    [hosts, dotStates, routes, data.needsYouByHost, scope, onHostActions, toConnect, onConnect]
  )
  return { chrome, routes }
}
