import { useLocalSearchParams } from 'expo-router'
import { MobileWebShellScreen } from '../../../src/mobile-web-shell/MobileWebShellScreen'
import {
  shellScreenRoute,
  shellScreenRouteKey
} from '../../../src/mobile-web-shell/routing/shell-screen-route'
import { PageRouteUnavailableScreen } from '../../../src/mobile-web-shell/presentation/PageRouteUnavailableScreen'
import { firstParam } from '../../../src/navigation/route-param-reader'

export default function MobileAutomationsRoute() {
  const params = useLocalSearchParams()
  const hostId = firstParam(params.hostId)
  const search: Record<string, string> = {}
  for (const key of ['new', 'automation', 'server', 'run', 'runs']) {
    const value = firstParam(params[key])
    if (value) {
      search[key] = value
    }
  }
  const route = hostId
    ? shellScreenRoute({
        pathname: `/h/${encodeURIComponent(hostId)}/automations`,
        ...(Object.keys(search).length ? { params: search } : {})
      })
    : null
  if (!route) {
    return <PageRouteUnavailableScreen hostId={hostId} />
  }
  return <MobileWebShellScreen key={shellScreenRouteKey(route)} hostId={hostId} route={route} />
}
