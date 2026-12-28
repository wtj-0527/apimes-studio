import { hmac } from '@noble/hashes/hmac'
import { sha256 } from '@noble/hashes/sha256'
import { base64Url, fromBase64Url, randomBytes, utf8 } from './link-bytes'
export const resumeSecret = () => base64Url(randomBytes(32))
export function validSecret(value: unknown): value is string {
  return typeof value === 'string' && /^[\w-]{43}$/.test(value)
}
/** Names a path that has no session id. Both ends know the secret from their encrypted signaling. */
export const leasedPathId = (secret: string, grantId: string) =>
  base64Url(mac(fromBase64Url(secret), 'leased', grantId))
export function mac(key: Uint8Array, ...fields: unknown[]) {
  return hmac(sha256, key, utf8(JSON.stringify(['desktop-resume-v1', ...fields])))
}
