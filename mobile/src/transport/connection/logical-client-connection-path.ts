import {
  type RelayHostReachability,
  isAppCheckVerdict,
  isRelayPlanVerdict
} from '../relay/relay-host-reachability'
import type { MobileConnectionPath } from './stable-logical-rpc-client'

export class LogicalClientConnectionPath {
  private migration: MobileConnectionPath | null = null
  private recovery: MobileConnectionPath | null = null
  private recoveryAttempt = 0
  private pairingRejected = false
  private relayHostReachability: RelayHostReachability = 'connecting'
  private relayRefusedAt: number | null = null
  private readonly listeners = new Set<() => void>()

  constructor(private readonly isConnected: () => boolean) {}

  pending(): MobileConnectionPath | null {
    return this.isConnected() ? null : (this.migration ?? this.recovery)
  }

  setMigration(path: MobileConnectionPath | null): void {
    this.update(() => {
      this.migration = path
    })
  }

  reconnectAttempt(activeAttempt: number): number {
    return this.pending() === 'relay'
      ? Math.max(activeAttempt, this.recoveryAttempt)
      : activeAttempt
  }

  isPairingRejected(): boolean {
    return this.pairingRejected
  }

  setPairingRejected(rejected: boolean): void {
    this.update(() => {
      this.pairingRejected = rejected
    })
  }

  getRelayHostReachability(): RelayHostReachability {
    return this.relayHostReachability
  }

  setRelayHostReachability(reachability: RelayHostReachability): void {
    this.update(() => {
      this.relayHostReachability = reachability
    })
  }

  getRelayRefusedAt(): number | null {
    return this.relayRefusedAt
  }

  noteRelayRefusal(): void {
    this.relayRefusedAt = Date.now()
    // The verdict stands already, so only its age is news.
    if (this.relayHostReachability === 'credential-refused') {
      this.notify()
    }
  }

  clearAfterConnected(): void {
    this.migration = null
    this.recovery = null
    this.recoveryAttempt = 0
    // Why: an authenticated session is the desktop accepting this device.
    this.pairingRejected = false
    this.relayHostReachability = 'connecting'
    this.relayRefusedAt = null
  }

  setRecovery(path: MobileConnectionPath | null, attempt?: number): void {
    this.update(() => {
      this.recovery = path
      if (path === null) {
        this.recoveryAttempt = 0
      } else if (attempt !== undefined) {
        this.recoveryAttempt = Math.max(0, Math.trunc(attempt))
      }
    })
  }

  setRecoveryAttempt(attempt: number): void {
    this.update(() => {
      this.recoveryAttempt = Math.max(0, Math.trunc(attempt))
    })
  }

  holdsSteadyVerdict(): boolean {
    return (
      this.relayHostReachability === 'credential-refused' ||
      this.relayHostReachability === 'host-offline' ||
      this.relayHostReachability === 'host-unresponsive' ||
      this.relayHostReachability === 'signed-out' ||
      isAppCheckVerdict(this.relayHostReachability) ||
      isRelayPlanVerdict(this.relayHostReachability)
    )
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private update(apply: () => void): void {
    const previousPath = this.pending()
    const previousAttempt = this.reconnectAttempt(0)
    const previousRejected = this.pairingRejected
    const previousReachability = this.relayHostReachability
    apply()
    // A steady refused, offline or signed-out verdict outranks path and attempt, so retries under it must not
    // refresh every listener (Home re-projects all hosts) when nothing visible changed.
    if (
      previousRejected === this.pairingRejected &&
      previousReachability === this.relayHostReachability &&
      (this.holdsSteadyVerdict() ||
        (previousPath === this.pending() && previousAttempt === this.reconnectAttempt(0)))
    ) {
      return
    }
    this.notify()
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener()
    }
  }
}
