import type { RpcFailure, RpcResponse } from '../transport/rpc/rpc-wire-types'
import { RELAY_PAIRED_PHONE_LIMIT_CODE } from '../../../src/shared/apimes/relay-paired-phone-limit'

// Old hosts refuse at the mobile allowlist before dispatch, so unavailable pairing probes can answer forbidden.
// Retain method_not_found compatibility if dispatch ordering changes; callers may then commit LAN-only and retire pending secrets.
// Intersect the failure type so a false result does not narrow unrelated refusal codes to RpcSuccess.
// APIMes fork layer: the relay refused this phone past the account's paired-phone limit, so the
// desktop serves it on the same network only, like a desktop without relay.
export function isPairingRelayRpcUnavailable(response: RpcResponse): response is RpcFailure & {
  error: { code: 'method_not_found' | 'forbidden' | typeof RELAY_PAIRED_PHONE_LIMIT_CODE }
} {
  return (
    !response.ok &&
    (response.error.code === 'method_not_found' ||
      response.error.code === 'forbidden' ||
      response.error.code === RELAY_PAIRED_PHONE_LIMIT_CODE)
  )
}

/** Pairing through the relay (away from the desktop's network) hit the account's paired-phone limit. */
export class RelayPairedPhoneLimitError extends Error {
  constructor() {
    super(RELAY_PAIRED_PHONE_LIMIT_CODE)
    this.name = 'RelayPairedPhoneLimitError'
  }
}

// A relay-path pairing has no same-network fallback, so a refused provision ends the pairing.
export function relayPathPairingRefusal(code: string): Error {
  return code === RELAY_PAIRED_PHONE_LIMIT_CODE
    ? new RelayPairedPhoneLimitError()
    : new Error('relay pairing RPC unavailable after relay path authentication')
}
