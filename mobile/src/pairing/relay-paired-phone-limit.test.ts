import { describe, expect, it } from 'vitest'
import type { Translate } from '../i18n/mobile-i18n'
import { getPairingFailureMessage } from './pairing-failure-message'
import {
  isPairingRelayRpcUnavailable,
  RelayPairedPhoneLimitError,
  relayPathPairingRefusal
} from './pairing-relay-rpc-unavailable'

const t: Translate = (key, fallback) => `${key}|${fallback}`

const refusal = (code: string) => ({ id: '1', ok: false, error: { code, message: code } }) as const

describe('paired-phone limit while pairing (APIMes Studio subscription)', () => {
  it('pairs for the same network only when the relay refused the phone past the limit', () => {
    expect(isPairingRelayRpcUnavailable(refusal('paired_phone_limit'))).toBe(true)
    expect(isPairingRelayRpcUnavailable(refusal('forbidden'))).toBe(true)
    expect(isPairingRelayRpcUnavailable(refusal('relay_control_not_active'))).toBe(false)
    expect(isPairingRelayRpcUnavailable({ id: '1', ok: true, result: {} })).toBe(false)
  })

  it('ends a pairing through the relay with the limit named, other refusals as before', () => {
    expect(relayPathPairingRefusal('paired_phone_limit')).toBeInstanceOf(RelayPairedPhoneLimitError)
    expect(relayPathPairingRefusal('forbidden')).not.toBeInstanceOf(RelayPairedPhoneLimitError)
  })

  it('explains a refused pairing through the relay without pointing at a purchase', () => {
    const message = getPairingFailureMessage({
      screen: 'scan',
      error: new RelayPairedPhoneLimitError(),
      timedOut: false,
      timeoutMs: 30_000,
      t
    })
    expect(message).toMatch(/^apimes\.relayPlan\.pairedLimit\|/)
    expect(message).not.toMatch(/subscri|buy|purchase/i)
  })
})
