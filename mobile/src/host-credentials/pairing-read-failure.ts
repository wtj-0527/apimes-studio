import { connectionLogStore } from '../diagnostics/connection/persisted-connection-log-store'

// Expo's iOS wording per OSStatus; its message is the only place the status survives.
const KEYCHAIN_REASONS: readonly [string, string][] = [
  ['User interaction is not allowed', 'errSecInteractionNotAllowed'],
  ['No keychain is available', 'errSecNotAvailable'],
  ['Authentication failed', 'errSecAuthFailed'],
  ['Unable to decode the provided data', 'errSecDecode'],
  ['I/O error', 'errSecIO'],
  ['parameters passed to a function were not valid', 'errSecParam'],
  ['Failed to allocate memory', 'errSecAllocate'],
  ['User canceled the operation', 'errSecUserCanceled'],
  ['required entitlement', 'errSecMissingEntitlement'],
  ['pairing keychain presence record is invalid', 'presence-record-invalid']
]

/** A fixed name for a failed read; never the message, which can carry the item's key. */
export function pairingReadFailureKind(error: unknown): string {
  const message = error instanceof Error ? error.message : ''
  const known = KEYCHAIN_REASONS.find(([words]) => message.includes(words))
  if (known) {
    return known[1]
  }
  const code = error && typeof error === 'object' && 'code' in error ? error.code : null
  return typeof code === 'string' && /^[A-Z][A-Z0-9_]{2,48}$/.test(code) ? code : 'unknown'
}

export function recordPairingReadFailure(hostId: string, error: unknown): void {
  const now = Date.now()
  connectionLogStore.append(hostId, {
    id: `pairing-read-failed-${now}`,
    ts: now,
    level: 'error',
    code: 'pairing-read-failed',
    message: 'Saved pairing could not be read',
    detail: pairingReadFailureKind(error)
  })
}
