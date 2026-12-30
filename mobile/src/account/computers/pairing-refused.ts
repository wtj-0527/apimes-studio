import type { RpcClientContextValue } from '../../transport/connection/rpc-client-context-contract'

export type RefusalEvidence = Pick<
  RpcClientContextValue,
  'getState' | 'isPairingRejected' | 'getRelayHostReachability'
>

/** Whether the computer said it no longer takes this phone's pairing. */
export function isPairingRefused(connections: RefusalEvidence, hostId: string): boolean {
  const state = connections.getState(hostId)
  return (
    state === 'auth-failed' ||
    (state !== 'connected' &&
      (connections.isPairingRejected(hostId) ||
        connections.getRelayHostReachability(hostId) === 'credential-refused'))
  )
}

/** Leaves out a single failure over Relay, which can be a passing one that a redial clears. */
export function isPairingRefusedForGood(
  connections: RefusalEvidence & Pick<RpcClientContextValue, 'getActivePath'>,
  hostId: string
): boolean {
  return (
    isPairingRefused(connections, hostId) &&
    (connections.getState(hostId) !== 'auth-failed' ||
      connections.isPairingRejected(hostId) ||
      connections.getRelayHostReachability(hostId) === 'credential-refused' ||
      connections.getActivePath(hostId) !== 'relay')
  )
}
