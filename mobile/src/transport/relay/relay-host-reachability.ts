import { appCheckStatus } from '../../app-attestation/app-token-source'
import {
  MOBILE_RELAY_CLOSE_CODE,
  MOBILE_RELAY_PHONE_CLOSE_REASON
} from '../../../../src/shared/remote-runtime/relay/mobile-relay-close-codes'

// No native imports: diagnostics also run in the browser.

// Unknown failures remain connecting; only named relay evidence establishes a desktop verdict.
export type RelayHostReachability =
  | 'connecting'
  | 'signed-out' // the cell named the desktop's own Orca Cloud sign-out as the reason
  | 'host-offline' // 4404: the cell answered, the desktop is not attached to it
  | 'host-unresponsive' // 4404 attach-timeout: the desktop is attached, but its data link never opened
  | 'credential-refused' // relay-hello 4401 / director 401: this device's relay credential was refused
  | 'unreachable' // 1006: the phone never reached the cell
  // APIMes fork layer: 4429 with an APIMes Studio subscription reason; the desktop's account decides.
  | 'plan-required' // the desktop's APIMes account has no live Studio subscription
  | 'daily-limit' // the account used up today's relay traffic
  // APIMes fork layer: 4429 app-attestation-required; APIMes admits only the official app through the
  // relay and this one could not prove it is (outdated, modified, or no hardware attestation).
  | 'app-update-required'
  | 'app-check-temporary'
  | 'app-check-offline'
  | 'app-check-rejected'

// Only the cell's close reason can name a sign-out or an attach timeout; a close code never does.
export type RelayHostReachabilityFromCloseCode = Exclude<
  RelayHostReachability,
  'signed-out' | 'host-unresponsive'
>

// Transport close: the socket errored or closed without a cell-issued code.
const TRANSPORT_CLOSE_CODE = 1006

// The known verdicts the relay names in its 4429 close reason.
const RELAY_LIMIT_VERDICTS: Readonly<Record<string, RelayHostReachabilityFromCloseCode>> = {
  [MOBILE_RELAY_PHONE_CLOSE_REASON.STUDIO_PLAN_REQUIRED]: 'plan-required',
  [MOBILE_RELAY_PHONE_CLOSE_REASON.RELAY_DAILY_LIMIT]: 'daily-limit',
  [MOBILE_RELAY_PHONE_CLOSE_REASON.APP_ATTESTATION_REQUIRED]: 'app-check-rejected'
}

/** The known reason a 4429 close named, or '' for any other close. */
export function relayPlanReasonOf(code: number, closeReason: string): string {
  return code === MOBILE_RELAY_CLOSE_CODE.LIMIT_EXCEEDED &&
    Object.hasOwn(RELAY_LIMIT_VERDICTS, closeReason)
    ? closeReason
    : ''
}

/** True for the verdicts that only the desktop's APIMes Studio subscription can lift. */
export function isRelayPlanVerdict(reachability: RelayHostReachability): boolean {
  return reachability === 'plan-required' || reachability === 'daily-limit'
}

export function relayHostReachabilityForCloseCode(
  code: number,
  credentialRejected: boolean,
  closeReason = ''
): RelayHostReachabilityFromCloseCode {
  switch (code) {
    case MOBILE_RELAY_CLOSE_CODE.LIMIT_EXCEEDED:
      if (closeReason === MOBILE_RELAY_PHONE_CLOSE_REASON.APP_ATTESTATION_REQUIRED) {
        const status = appCheckStatus()
        if (status === 'rejected 426') {
          return 'app-update-required'
        }
        if (status === 'pending' || status.startsWith('service failure ')) {
          return 'app-check-temporary'
        }
        if (status === 'network failure') {
          return 'app-check-offline'
        }
        return 'app-check-rejected'
      }
      // Close reasons are free text; only exact known members count.
      return Object.hasOwn(RELAY_LIMIT_VERDICTS, closeReason)
        ? RELAY_LIMIT_VERDICTS[closeReason]!
        : 'connecting'
    case MOBILE_RELAY_CLOSE_CODE.HOST_OFFLINE:
      return 'host-offline'
    case MOBILE_RELAY_CLOSE_CODE.BAD_OUTER_CREDENTIAL:
      return credentialRejected ? 'credential-refused' : 'connecting'
    case TRANSPORT_CLOSE_CODE:
      return 'unreachable'
    default:
      return 'connecting'
  }
}

export function isAppCheckVerdict(
  verdict: RelayHostReachability
): verdict is
  | 'app-check-temporary'
  | 'app-update-required'
  | 'app-check-offline'
  | 'app-check-rejected' {
  return (
    verdict === 'app-update-required' ||
    verdict === 'app-check-temporary' ||
    verdict === 'app-check-offline' ||
    verdict === 'app-check-rejected'
  )
}
