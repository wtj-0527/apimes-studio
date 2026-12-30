import type { RpcClient } from '../rpc/rpc-client-contract'
import type { MobileConnectionPath } from './stable-logical-rpc-client'
import type { RelayHostReachability } from '../relay/relay-host-reachability'
export type StableLogicalRpcClient = RpcClient & {
  migrateTo(
    session: RpcClient,
    path: MobileConnectionPath,
    timeoutMs?: number,
    // Allow a racing caller to withdraw after replacement authentication, before closing the active winner.
    shouldAbort?: () => boolean,
    subscribeAbort?: (check: () => void) => () => void
  ): Promise<void>
  resumeDial(session: RpcClient, path: MobileConnectionPath): void
  suspendActiveSession(): void
  getActivePath(): MobileConnectionPath
  // The path the user is waiting on while migration or scheduled recovery is active.
  getPendingPath(): MobileConnectionPath | null
  setRecoveryPath(path: MobileConnectionPath | null, attempt?: number): void
  setRecoveryAttempt(attempt: number): void
  // Latched when the desktop has repeatedly refused this device's relay credential.
  setPairingRejected(rejected: boolean): void
  isPairingRejected(): boolean
  // Latch authoritative relay close reasons or repeated identical failures naming the desktop’s state.
  setRelayHostReachability(reachability: RelayHostReachability): void
  getRelayHostReachability(): RelayHostReachability
  // Every refusal of the credential by the relay, also while the verdict stays the same.
  noteRelayRefusal(): void
  getRelayRefusedAt(): number | null
  // Recovery attempts share this signal so status-only changes rerender.
  onConnectionPathChange(listener: () => void): () => void
  getGeneration(): number
}
