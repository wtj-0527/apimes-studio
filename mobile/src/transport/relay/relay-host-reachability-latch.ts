import { appCheckRetrying, currentAppToken } from '../../app-attestation/app-token-source'
import { RelayOuterError } from '../../../../src/shared/remote-runtime/relay/client/relay-e2ee-link'
import { isHostAttachTimeout } from '../../../../src/shared/remote-runtime/relay/client/relay-host-offline-streak'
import { isExplicitCredentialRejection } from './relay-credential-eligibility'
import { RelayDirectorHttpError } from '../../../../src/shared/remote-runtime/relay/client/relay-director-resolve'
import {
  isAppCheckVerdict,
  isRelayPlanVerdict,
  relayHostReachabilityForCloseCode,
  type RelayHostReachability
} from './relay-host-reachability'

// A single failure is a blip; the same verdict twice in a row is a state.
export const RELAY_HOST_REACHABILITY_STREAK = 2

// A director 401 explicitly refuses the credential before the cell is reached.
export function relayHostReachabilityForFailure(error: Error | null): RelayHostReachability {
  if (isHostAttachTimeout(error)) {
    return 'host-unresponsive'
  }
  if (error instanceof RelayOuterError) {
    return relayHostReachabilityForCloseCode(
      error.code,
      isExplicitCredentialRejection(error),
      error.closeReason
    )
  }
  if (error instanceof RelayDirectorHttpError && error.status === 401) {
    return 'credential-refused'
  }
  return 'connecting'
}

// Both are the cell's 4404, so they count as one outage and the newest names it.
const isNoHost = (reachability: RelayHostReachability): boolean =>
  reachability === 'host-offline' || reachability === 'host-unresponsive'

// Latch consecutive identical failures until authenticated connection; app resume/gate lifts provide no recovery evidence.
export class RelayHostReachabilityLatch {
  private candidate: RelayHostReachability = 'connecting'
  private streak = 0
  private reported: RelayHostReachability = 'connecting'
  // The last dial the relay refused for want of an app token.
  private appRefusal: Error | null = null
  private reporter: ((reachability: RelayHostReachability) => void) | null = null

  current(): RelayHostReachability {
    return this.reported
  }

  reportTo(reporter: (reachability: RelayHostReachability) => void): void {
    this.reporter = reporter
    reporter(this.reported)
  }

  record(error: Error | null): void {
    // A later unlabelled offline close only lost its reason; retain signed-out until connection.
    if (this.reported === 'signed-out') {
      return
    }
    const next = relayHostReachabilityForFailure(error)
    if (isAppCheckVerdict(next)) {
      this.appRefusal = error
      if (appCheckRetrying()) {
        this.withdrawAppVerdict()
        return
      }
    }
    // Unmapped failures break the streak but do not prove the last reported outage ended.
    if (next === 'connecting') {
      this.streak = 0
      return
    }
    this.streak =
      next === this.candidate || (isNoHost(next) && isNoHost(this.candidate)) ? this.streak + 1 : 1
    this.candidate = next
    // A relay-hello refusal is the cell's verdict and gates the redial that would repeat it; a subscription
    // refusal is APIMes' verdict on the account, named outright.
    if (
      isExplicitCredentialRejection(error) ||
      // With a token now in hand, the refused dial may have left just before it came.
      (isAppCheckVerdict(next) && currentAppToken() === null) ||
      isRelayPlanVerdict(next) ||
      this.streak >= RELAY_HOST_REACHABILITY_STREAK
    ) {
      this.publish(next)
    }
  }

  /** Follows the app check between dials; true when a new token, or a check that
   *  starts over, makes the refused dials a finished streak: dial again now. */
  syncAppCheck(): boolean {
    if (!this.appRefusal) {
      return false
    }
    const verified = currentAppToken() !== null
    if (!verified && !appCheckRetrying()) {
      this.publish(relayHostReachabilityForFailure(this.appRefusal))
      return false
    }
    if (verified) {
      this.appRefusal = null
    }
    return this.withdrawAppVerdict() || verified
  }

  private withdrawAppVerdict(): boolean {
    this.streak = 0
    if (!isAppCheckVerdict(this.reported)) {
      return false
    }
    this.publish('connecting')
    return true
  }

  // The cell named the reason outright, so there is no streak to earn.
  assert(reachability: RelayHostReachability): void {
    this.candidate = reachability
    this.streak = 0
    this.publish(reachability)
  }

  clear(): void {
    this.candidate = 'connecting'
    this.streak = 0
    this.appRefusal = null
    this.publish('connecting')
  }

  // Publish unconditionally; LogicalClientConnectionPath.update owns deduplication.
  private publish(reachability: RelayHostReachability): void {
    this.reported = reachability
    if (!isAppCheckVerdict(reachability) && reachability !== 'connecting') {
      this.appRefusal = null
    }
    this.reporter?.(reachability)
  }
}
