import {
  desktopRoutes,
  type DesktopRoute,
  type DesktopPreferences
} from '../../../shared/apimes/desktop-remote'

export function readPreferences(value: unknown): DesktopPreferences {
  if (value === undefined) {
    return { direct: true, peer: true, relay: true }
  }
  if (
    value &&
    typeof value === 'object' &&
    'direct' in value &&
    typeof value.direct === 'boolean' &&
    'peer' in value &&
    typeof value.peer === 'boolean' &&
    'relay' in value &&
    typeof value.relay === 'boolean'
  ) {
    return { direct: value.direct, peer: value.peer, relay: value.relay }
  }
  return { direct: false, peer: false, relay: false }
}

export function routePlan(settings: DesktopPreferences, cooling: boolean) {
  return desktopRoutes.filter((route) => settings[route] && !(route === 'peer' && cooling))
}

export const failedPeers = new Map<string, number>()
export class RouteChanges {
  plan(id: string, settings: DesktopPreferences) {
    const manual = this.pending(id)
    this.manual.delete(id)
    return routePlan(settings, !manual && (failedPeers.get(id) ?? 0) > performance.now())
  }
  private offers = new Map<string, DesktopRoute[]>()
  private manual = new Map<string, number>()
  pending(id: string) {
    return (this.manual.get(id) ?? 0) > performance.now()
  }
  update(
    id: string,
    active: DesktopRoute | undefined,
    previous: DesktopPreferences,
    next: DesktopPreferences
  ) {
    if (!desktopRoutes.some((route) => next[route])) {
      this.manual.delete(id)
    }
    const offered = this.offers.get(id)
    const better =
      active && next[active]
        ? desktopRoutes
            .slice(0, desktopRoutes.indexOf(active))
            .filter((route) => next[route] && (!previous[route] || offered?.includes(route)))
        : []
    if (better.length) {
      this.offers.set(id, better)
    } else {
      this.offers.delete(id)
    }
    return active ? !next[active] : desktopRoutes.some((route) => previous[route] !== next[route])
  }
  clear(id: string) {
    this.offers.delete(id)
  }
  offered(id: string) {
    return this.offers.has(id)
  }
  reconnect(id: string) {
    if (!this.offers.delete(id)) {
      return false
    }
    this.manual.set(id, performance.now() + 45000)
    return true
  }
}

export function discoverRoutes(response: unknown) {
  const supportsProbe =
    !!response && typeof response === 'object' && 'probe' in response && response.probe === 1
  const addresses = supportsProbe && 'addresses' in response ? response.addresses : response
  if (
    !Array.isArray(addresses) ||
    addresses.length > 6 ||
    !addresses.every((value) => typeof value === 'string')
  ) {
    throw new Error('addresses')
  }
  return { addresses, supportsProbe }
}

export async function chooseRoute<T>(
  plan: DesktopRoute[],
  attempt: Record<DesktopRoute, () => Promise<T | null>>,
  signal: AbortSignal
) {
  for (const route of plan) {
    signal.throwIfAborted()
    const value = await attempt[route]()
    if (value !== null) {
      return { route, value }
    }
  }
  throw new Error('no allowed route')
}
