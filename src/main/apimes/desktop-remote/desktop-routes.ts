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
  return desktopRoutes.filter(
    (route) => settings[route] && !(route === 'peer' && cooling && settings.relay)
  )
}

export async function confirmDirect(
  control: { stage: string; directResult?: (success: boolean) => void },
  request: (method: string) => Promise<unknown>
) {
  control.directResult?.(true)
  control.stage = 'direct_confirmation'
  if ((await request('direct')) !== true) {
    throw new Error('signal')
  }
}

export function dialFailure(stage: string, error: unknown) {
  const timeout = error instanceof Error && error.message === 'timeout'
  if (
    stage === 'signal_handshake' ||
    stage === 'signal_authentication' ||
    stage === 'addresses' ||
    stage === 'direct_confirmation'
  ) {
    return timeout ? 'signaling_timeout' : 'signaling_failed'
  }
  return timeout ? 'exchange_timeout' : 'dial_failed'
}

export const failedPeers = new Map<string, number>()
export class RouteChanges {
  private directFailures = new Map<string, { count: number; until: number }>()
  directResult(id: string, success: boolean) {
    if (success) {
      this.directFailures.delete(id)
      return
    }
    const last = this.directFailures.get(id)
    const count = last && last.until > performance.now() ? last.count + 1 : 1
    this.directFailures.set(id, { count, until: performance.now() + 30000 })
  }
  plan(id: string, settings: DesktopPreferences) {
    const manual = this.pending(id)
    this.manual.delete(id)
    const cooling = !manual && (failedPeers.get(id) ?? 0) > performance.now()
    const plan = routePlan(settings, cooling)
    const direct = this.directFailures.get(id)
    if (direct && direct.until <= performance.now()) {
      this.directFailures.delete(id)
    } else if (!manual && direct && direct.count >= 2 && plan.length > 1 && plan[0] === 'direct') {
      return [...plan.slice(1), plan[0]]
    }
    return plan
  }
  connected(id: string, route: DesktopRoute, settings: DesktopPreferences) {
    if (route === 'relay' && settings.peer && (failedPeers.get(id) ?? 0) > performance.now()) {
      this.offers.set(id, ['peer'])
    }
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

export function describeRoutes(
  addresses: string[],
  request: { probe?: unknown; resume?: unknown }
) {
  if (request.probe !== 1) {
    return addresses
  }
  return { addresses, probe: 1, resume: request.resume === 1 ? 1 : undefined }
}
export function supportsResume(message: unknown) {
  return (
    !!message &&
    typeof message === 'object' &&
    'probe' in message &&
    message.probe === 1 &&
    'resume' in message &&
    message.resume === 1
  )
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
