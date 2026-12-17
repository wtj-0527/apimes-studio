export type RoutePreferences = Readonly<{
  direct: boolean
  relay: boolean
  p2p: boolean
}>

export type Route = keyof RoutePreferences

export function routePlan(allowed: RoutePreferences, connected: Route | null, consent: boolean) {
  const peer = allowed.p2p && consent
  const keep = connected !== null && (connected === 'p2p' ? peer : allowed[connected])
  const active = keep ? connected : null
  return {
    active,
    probeDirect: allowed.direct && active !== 'direct',
    dialRelay: allowed.relay && active === null,
    negotiatePeer: peer && active === 'relay',
    needsSignaling: peer && !active && !allowed.direct && !allowed.relay
  }
}
