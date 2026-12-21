import { useMemo } from 'react'
import type { HostCatalogEntry } from '../../host-catalog/host-profile'
import { useHomeHostRoutes, type HomeHostRoute } from '../use-home-host-routes'
import type { MobileHomeData } from '../use-mobile-home-data'
import { useHomeComputerScope } from './home-computer-scope'
import type { HomeComputerChromeValue } from './HomeComputerChrome'

/** What every Home tab's bar and computer strip read: the computers, their routes and the scope. */
export function useHomeComputerChromeValue(
  data: MobileHomeData,
  onHostActions: (host: HostCatalogEntry) => void
): { chrome: HomeComputerChromeValue; routes: readonly HomeHostRoute[] } {
  const pairedHostIds = useMemo(() => data.hostCatalog.map((host) => host.id), [data.hostCatalog])
  const scope = useHomeComputerScope({
    pairedHostIds,
    catalogAuthoritative: data.hostCatalogAuthoritative
  })
  const routes = useHomeHostRoutes(data)
  const chrome = useMemo(
    (): HomeComputerChromeValue => ({
      hosts: data.sortedHostCatalog,
      hostStates: data.hostStates,
      routes: Object.fromEntries(routes.map((route) => [route.id, route.status])),
      needsYouByHost: data.needsYouByHost,
      scope,
      onHostActions
    }),
    [data.sortedHostCatalog, data.hostStates, routes, data.needsYouByHost, scope, onHostActions]
  )
  return { chrome, routes }
}
