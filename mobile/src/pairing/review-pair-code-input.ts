// APIMes fork layer: the paste box takes a pairing code as before, or an APIMes review code
// (review-pair-code.ts), which APIMes trades for a fresh one-time pairing link.
import Constants from 'expo-constants'
import { Platform } from 'react-native'
import type { PairingOffer } from '../../../src/shared/remote-runtime/pairing/mobile-relay-pairing-offer'
import { parsePairingCode } from './pairing'
import {
  normalizeReviewPairCode,
  redeemReviewPairCode,
  type ReviewPairRedeemResult
} from './review-pair-code'

type Translate = (key: string, fallback: string) => string
export type PastedPairingCode = { offer: PairingOffer } | { error: string }

/** The offer a pasted text stands for, or the message to show. */
export async function resolvePastedPairingCode(
  input: string,
  t: Translate,
  onRedeeming: () => void,
  redeem: (code: string) => Promise<ReviewPairRedeemResult> = redeemWithApimes
): Promise<PastedPairingCode> {
  const code = normalizeReviewPairCode(input.trim())
  if (!code) {
    const offer = parsePairingCode(input)
    return offer
      ? { offer }
      : {
          error: t(
            'app.pairScan.invalidPairingCode',
            'Not a valid pairing code — copy it from your computer and paste again'
          )
        }
  }
  onRedeeming()
  const result = await redeem(code)
  const offer = result.ok ? parsePairingCode(result.pairingUrl) : null
  if (offer) {
    return { offer }
  }
  if (!result.ok && result.reason === 'invalid_code') {
    return {
      error: t('app.pairScan.reviewCodeInvalid', 'This review code is not valid or was disabled')
    }
  }
  if (!result.ok && result.reason === 'host_unavailable') {
    return {
      error: t(
        'app.pairScan.reviewHostUnavailable',
        'The review computer is not ready yet — try again in a minute'
      )
    }
  }
  return {
    error: t(
      'app.pairScan.reviewCodeFailed',
      'Could not check the review code — check the network and try again'
    )
  }
}

function redeemWithApimes(code: string): Promise<ReviewPairRedeemResult> {
  return redeemReviewPairCode(code, {
    fetch: (...args) => fetch(...args),
    appVersion: Constants.expoConfig?.version ?? null,
    platform: Platform.OS
  })
}
