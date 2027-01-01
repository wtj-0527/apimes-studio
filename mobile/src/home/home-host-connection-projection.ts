import type { HostCatalogEntry } from '../host-catalog/host-profile'
import type { Translate } from '../i18n/mobile-i18n'
import type { RelayHostReachability } from '../transport/relay/relay-host-reachability'
import type { MobileConnectionPath } from '../transport/connection/stable-logical-rpc-client'
import {
  classifyConnection,
  isConnectionDialing,
  isPairingGone,
  needsPairingLabel,
  type ConnectionVerdict
} from '../transport/connection/connection-health'
import type { ConnectionState } from '../transport/connection/connection-state'
import { resolveHomeHostConnectionState } from '../transport/hosts/home-host-auto-connect'

export type HomeHostConnectionProjectionEntry = {
  hostId: string
  path: MobileConnectionPath
  pendingPath: MobileConnectionPath | null
  pairingRejected: boolean
  relayHostReachability: RelayHostReachability
}

export type HomeHostConnections = Record<string, HomeHostConnectionProjectionEntry>

export function projectHomeHostConnections(
  entries: readonly HomeHostConnectionProjectionEntry[]
): HomeHostConnections {
  // Why: a host named `__proto__` must land as an own key, not mutate the prototype.
  const byHostId: HomeHostConnections = Object.create(null)
  for (const entry of entries) {
    byHostId[entry.hostId] = entry
  }
  Object.setPrototypeOf(byHostId, Object.prototype)
  return byHostId
}

export type HomeHostConnectionInputs = {
  autoConnectHostIds: readonly string[]
  hostAttempts: Readonly<Record<string, number>>
  hostConnections: HomeHostConnections
  hostLastConnected: Readonly<Record<string, number | null>>
  hostStates: Readonly<Record<string, ConnectionState>>
}

/** A paired desktop's connection as its Home row shows it. */
export function classifyHomeHostConnection(
  host: {
    relayTrialEndsAt?: number | null
    id: string
    endpoint: string
  },
  inputs: HomeHostConnectionInputs,
  t: Translate,
  nowMs?: number
): { state: ConnectionState; verdict: ConnectionVerdict } {
  const state = resolveHomeHostConnectionState(
    host.id,
    inputs.hostStates[host.id],
    inputs.autoConnectHostIds
  )
  const connection = inputs.hostConnections[host.id]
  const verdict = classifyConnection(
    {
      state,
      reconnectAttempts: inputs.hostAttempts[host.id] ?? 0,
      lastConnectedAt: inputs.hostLastConnected[host.id] ?? null,
      endpoint: host.endpoint,
      pendingPath: connection?.pendingPath ?? null,
      pairingRejected: connection?.pairingRejected ?? false,
      relayHostReachability: connection?.relayHostReachability ?? 'connecting',
      relayTrialEndsAt: host.relayTrialEndsAt,
      nowMs
    },
    t
  )
  return { state, verdict }
}

/** Whether trying again can bring any of these computers back: one that refuses this phone, or whose
 *  pairing is missing here, has to be paired again first. */
export function canReconnectAny(
  hosts: readonly Pick<HostCatalogEntry, 'id' | 'credentialStatus'>[],
  { hostConnections, hostStates }: Pick<HomeHostConnectionInputs, 'hostConnections' | 'hostStates'>
): boolean {
  return hosts.some(({ id, credentialStatus }) => {
    const connection = hostConnections[id]
    const isRefused =
      hostStates[id] === 'auth-failed' ||
      connection?.pairingRejected === true ||
      connection?.relayHostReachability === 'credential-refused'
    return credentialStatus !== 'missing' && !isRefused
  })
}

/** What an unreadable or missing pairing says, ahead of any connection verdict. */
export function pairingCredentialVerdict(
  status: HostCatalogEntry['credentialStatus'] | undefined,
  t: Translate
): ConnectionVerdict | null {
  switch (status) {
    case 'missing':
      return {
        kind: 'auth-failed',
        label: needsPairingLabel(t)
      }
    case 'temporarily-unavailable':
      return {
        kind: 'warning',
        label: t(
          'components.hostCard.pairingTemporarilyUnavailable',
          'Pairing temporarily unavailable'
        )
      }
    case 'ready':
    case undefined:
      return null
  }
}

/** A computer's row reduced to the state whose dot matches it: amber dialing or warning, red for an error. */
export function homeHostDotState(
  state: ConnectionState,
  verdict: ConnectionVerdict
): ConnectionState {
  if (isPairingGone(verdict)) {
    return 'disconnected'
  }
  switch (verdict.kind) {
    case 'unreachable':
    case 'auth-failed':
      return 'auth-failed'
    case 'warning':
      return 'reconnecting'
    case 'normal':
      return state === 'connected' || !isConnectionDialing(verdict) ? state : 'connecting'
  }
}

/** Home's one dot for all computers: online, else still connecting, else the worst of the rest. */
export function homeFleetDotState(states: readonly ConnectionState[]): ConnectionState {
  const order: ConnectionState[] = ['connected', 'connecting', 'reconnecting', 'auth-failed']
  return order.find((state) => states.includes(state)) ?? 'disconnected'
}

/** Home's bar: every computer it lists, those of the account not connected yet included. */
export function homeFleetSummary(
  paired: readonly ConnectionState[],
  toConnect: readonly { online: boolean }[]
): { dot: ConnectionState; online: number; count: number } {
  const states = [
    ...paired,
    ...toConnect.map(({ online }) => (online ? 'connected' : 'disconnected'))
  ]
  return {
    dot: homeFleetDotState(states),
    online: states.filter((state) => state === 'connected').length,
    count: states.length
  }
}

/** Paired desktops that answer nothing until something changes: not connected and not dialing, as
 *  their Home rows say (Disconnected, Can't connect, Can't reach, re-pair). */
export function homeUnreachableHostIds(
  hosts: readonly { id: string; endpoint: string }[],
  inputs: HomeHostConnectionInputs,
  nowMs: number,
  t: Translate
): string[] {
  return hosts.flatMap((host) => {
    const { state, verdict } = classifyHomeHostConnection(host, inputs, t, nowMs)
    return state !== 'connected' && !isConnectionDialing(verdict) ? [host.id] : []
  })
}
