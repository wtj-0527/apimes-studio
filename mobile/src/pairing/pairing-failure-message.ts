import type { Translate } from '../i18n/mobile-i18n'
import { PairingCodeRejectedError } from './pairing-candidate-race'
import { RuntimeAccessLinkError } from './mobile-pairing-offer-scope'
import { RelayPairedPhoneLimitError } from './pairing-relay-rpc-unavailable'

/** Failure copy for a first pairing from the scan or confirm screen. */
export function getPairingFailureMessage(args: {
  screen: 'scan' | 'confirm'
  error: unknown
  relayUnavailable?: boolean
  timedOut: boolean
  timeoutMs: number
  t: Translate
}): string {
  const { error, t } = args
  if (error instanceof PairingCodeRejectedError) {
    return t(
      'app.pairing.codeExpired',
      'This pairing code is no longer valid. Get a new code on your computer.'
    )
  }
  // APIMes fork layer: states the fact only; the iOS app may not point at a purchase (App Store 3.1.3(f)).
  if (error instanceof RelayPairedPhoneLimitError) {
    return t(
      'apimes.relayPlan.pairedLimit',
      'This computer has reached its phone limit. Remove an unused phone and try again.'
    )
  }
  if (error instanceof RuntimeAccessLinkError) {
    return t('app.pairing.wrongLink', 'Scan a mobile pairing code on your computer.')
  }
  return args.relayUnavailable
    ? t('app.pairing.noRelay', 'Could not connect to the relay.')
    : t('app.pairing.noReply', 'Your computer did not respond.')
}
export function canRetryPairing(error: unknown) {
  return !(error instanceof PairingCodeRejectedError || error instanceof RuntimeAccessLinkError)
}
