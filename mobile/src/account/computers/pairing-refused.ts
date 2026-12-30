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
