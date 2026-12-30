import { useDesktopAccess } from './desktop-access'
import { DesktopRouteLabel } from './desktop-route-tag'
import { RouteSwitch } from './RouteSwitch'
import { useSharesOwnAgents } from './use-shared-agent-routes'

/** The way back for a computer that only shares agents out: it has no network card to turn P2P on in. */
export function SharedOutPeerRoute() {
  const { preferences, devices } = useDesktopAccess()
  const sharesOwn = useSharesOwnAgents()
  const hasCard = devices?.some((device) => device.environmentId)
  if (!sharesOwn || hasCard || !preferences || preferences.peer) {
    return null
  }
  return (
    <div className="flex w-full items-center gap-3 border-t border-border pt-2 text-sm">
      <span className="flex min-w-0 flex-1">
        <DesktopRouteLabel icon route="peer" />
      </span>
      <RouteSwitch route="peer" preferences={preferences} />
    </div>
  )
}
