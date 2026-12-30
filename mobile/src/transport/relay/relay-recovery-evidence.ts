import {
  relayHostReachabilityForFailure,
  RelayHostReachabilityLatch
} from './relay-host-reachability-latch'
import { RelayPairingRejectionLatch } from './relay-pairing-rejection-latch'
import { isDirectorRefusal, RelayDirectorRefusalStreak } from './relay-director-refusal-streak'
import type { RelayRetryDelays } from './mobile-relay-retry-delays'
import type { RelayHostReachability } from './relay-host-reachability'
import type { StableLogicalRpcClient } from '../connection/stable-logical-rpc-client'

export type RelayRecoveryReporter = Pick<
  StableLogicalRpcClient,
  'setRecoveryAttempt' | 'setPairingRejected' | 'setRelayHostReachability' | 'noteRelayRefusal'
>

// Clear pairing rejection and host reachability together only after authenticated success on either path.
export class RelayRecoveryEvidence {
  private readonly pairingRejection = new RelayPairingRejectionLatch()
  private readonly hostReachability = new RelayHostReachabilityLatch()
  private readonly directorRefusals: RelayDirectorRefusalStreak
  private noteRefusal: () => void = () => {}

  constructor(
    private readonly delays: RelayRetryDelays,
    now: () => number
  ) {
    this.directorRefusals = new RelayDirectorRefusalStreak(now)
  }

  reportTo(logical: Omit<RelayRecoveryReporter, 'setRecoveryAttempt'>): void {
    this.pairingRejection.reportTo(logical.setPairingRejected)
    this.hostReachability.reportTo(logical.setRelayHostReachability)
    this.noteRefusal = logical.noteRelayRefusal
  }

  // Paces a failed dial's retry by the same evidence that shows "Relay refused access".
  // The first slow wait also publishes the refused verdict, which a pending credential's alternating cell
  // answers keep the latch from reaching on its own.
  failureDelayMs(hostOffline: boolean, failures: number, redial: boolean, floorMs: number): number {
    if (this.hostReachability.current() === 'plan-required') {
      return Math.max(floorMs, failures <= 1 ? 60000 : 120000)
    }
    const slow = this.directorRefusals.slowDelayMs(this.delays, failures, floorMs)
    if (slow === null) {
      return this.delays.failureDelayMs(hostOffline, failures, redial, floorMs)
    }
    const reported = this.hostReachability.current()
    if (reported !== 'credential-refused' && reported !== 'signed-out') {
      this.hostReachability.assert('credential-refused')
    }
    return slow
  }

  // directorRefusal: the attempt's director 401, which paces retries but is not the screen's verdict.
  record(error: Error | null, directorRefusal: Error | null = error): void {
    if (
      relayHostReachabilityForFailure(error) === 'credential-refused' ||
      isDirectorRefusal(directorRefusal)
    ) {
      this.noteRefusal()
    }
    this.pairingRejection.record(error)
    this.hostReachability.record(error)
    this.directorRefusals.note(directorRefusal)
  }

  assert(reachability: RelayHostReachability): void {
    this.hostReachability.assert(reachability)
  }

  syncAppCheck = (): boolean => this.hostReachability.syncAppCheck()

  clear(): void {
    this.pairingRejection.clear()
    this.hostReachability.clear()
    this.directorRefusals.clear()
  }
}
