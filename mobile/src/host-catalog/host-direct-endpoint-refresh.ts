import { isTailscaleEndpoint } from '../../../src/shared/remote-runtime/remote-runtime-tailscale-hint'
import type { StoredHostProfile } from './host-profile'

const NO_CANDIDATES: readonly string[] = []

export type HostDirectEndpointFields = Pick<StoredHostProfile, 'endpoint' | 'directEndpointOrigin'>

/** A saved endpoint becomes the desktop's to move once the desktop lists it as one of its own addresses. */
export function directEndpointListedByHost(
  row: HostDirectEndpointFields,
  endpoints: readonly string[]
): boolean {
  return row.directEndpointOrigin === undefined && endpoints.includes(row.endpoint)
}

// Cross-path discovery tries every LAN adapter, preferring the phone's current /24.
export function directEndpointCandidates(
  row: HostDirectEndpointFields,
  endpoints: readonly string[],
  options: { crossPaths?: boolean; localNetwork?: string | null } = {}
): readonly string[] {
  const listed = endpoints.includes(row.endpoint)
  if (
    row.directEndpointOrigin !== 'host' ||
    endpoints.length === 0 ||
    (listed && !options.crossPaths)
  ) {
    return NO_CANDIDATES
  }
  const tailscale = isTailscaleEndpoint(row.endpoint)
  // The same address on two interfaces is one dial.
  const unique = [...new Set(endpoints)]
  if (!options.crossPaths) {
    return nearestFirst(
      row.endpoint,
      unique.filter((candidate) => isTailscaleEndpoint(candidate) === tailscale)
    )
  }
  const subnet = options.localNetwork?.split(':')[1]
  const rank = (endpoint: string) => {
    if (isTailscaleEndpoint(endpoint)) {
      return 2
    }
    if (
      subnet &&
      (endpoint.startsWith(`ws://${subnet}.`) || endpoint.startsWith(`wss://${subnet}.`))
    ) {
      return 0
    }
    return 1
  }
  return nearestFirst(row.endpoint, unique).sort((a, b) => rank(a) - rank(b))
}

// On a multi-homed desktop, the address nearest the old one (a DHCP move stays in its subnet) is
// the one this phone most likely reaches; the stable sort keeps the desktop's order on ties.
function nearestFirst(saved: string, candidates: readonly string[]): string[] {
  return candidates
    .map((candidate) => ({ candidate, shared: sharedAddressSegments(saved, candidate) }))
    .sort((a, b) => b.shared - a.shared)
    .map(({ candidate }) => candidate)
}

function sharedAddressSegments(a: string, b: string): number {
  const segments = (endpoint: string): string[] => {
    try {
      return new URL(endpoint).hostname.replace(/^\[|\]$/g, '').split(/[.:]/)
    } catch {
      return []
    }
  }
  const left = segments(a)
  const right = segments(b)
  let shared = 0
  while (shared < left.length && left[shared] === right[shared]) {
    shared += 1
  }
  return shared
}
