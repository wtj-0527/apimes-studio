export type RoutePreferences = Readonly<{
  direct: boolean
  relay: boolean
  p2p: boolean
}>

export type Route = keyof RoutePreferences

export function routePlan(allowed: RoutePreferences, connected: Route | null) {
  const active = connected && allowed[connected] ? connected : null
  return {
    active,
    probeDirect: allowed.direct && active !== 'direct',
    dialRelay: allowed.relay && active === null,
    negotiatePeer: allowed.p2p && active === 'relay',
    needsSignaling: allowed.p2p && !active && !allowed.direct && !allowed.relay
  }
}

export function decodeRoutes(raw: string | null, legacy: string | null): RoutePreferences {
  if (raw === null) {
    return { direct: true, relay: true, p2p: legacy === null || legacy === 'yes' }
  }
  const saved: unknown = JSON.parse(raw)
  if (
    !saved ||
    typeof saved !== 'object' ||
    !('direct' in saved) ||
    typeof saved.direct !== 'boolean' ||
    !('relay' in saved) ||
    typeof saved.relay !== 'boolean' ||
    !('p2p' in saved) ||
    typeof saved.p2p !== 'boolean'
  ) {
    throw new Error('Invalid connection settings')
  }
  return { direct: saved.direct, relay: saved.relay, p2p: saved.p2p }
}
