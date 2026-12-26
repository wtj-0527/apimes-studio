import type { ConnectionState } from '../transport/connection/connection-state'
import type { HostCatalogEntry, HostProfile } from './host-profile'

export function selectConnectableHostProfiles(catalog: readonly HostCatalogEntry[]): HostProfile[] {
  return catalog.flatMap((entry) =>
    entry.credentialStatus === 'ready' && entry.profile ? [entry.profile] : []
  )
}

export function sortHostsByLastConnected<T extends { lastConnected: number }>(
  hosts: readonly T[]
): T[] {
  return [...hosts].sort((left, right) => right.lastConnected - left.lastConnected)
}

type DisplayHost = {
  id: string
  lastConnected: number
  credentialStatus?: HostCatalogEntry['credentialStatus']
}

export function sortHostsForDisplay<T extends DisplayHost>(
  hosts: readonly T[],
  states: Readonly<Record<string, ConnectionState | undefined>>,
  unreachable?: ReadonlySet<string>
): T[] {
  function rank(host: T) {
    if ((host.credentialStatus && host.credentialStatus !== 'ready') || unreachable?.has(host.id)) {
      return 2
    }
    switch (states[host.id]) {
      case 'connected':
        return 0
      case 'connecting':
      case 'handshaking':
      case 'reconnecting':
        return 1
      case 'auth-failed':
      case 'disconnected':
      case undefined:
        return 2
    }
  }
  return [...hosts].sort((a, b) => rank(a) - rank(b) || b.lastConnected - a.lastConnected)
}
