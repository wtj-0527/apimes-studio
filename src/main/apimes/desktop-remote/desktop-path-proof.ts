import { createHmac, randomBytes } from 'node:crypto'
export const resumeSecret = () => randomBytes(32).toString('base64url')
export function validSecret(value: unknown): value is string {
  return typeof value === 'string' && /^[\w-]{43}$/.test(value)
}
/** Names a path that has no session id. Both ends know the secret from their encrypted signaling. */
export const leasedPathId = (secret: string, grantId: string) =>
  mac(Buffer.from(secret, 'base64url'), 'leased', grantId).toString('base64url')
export function mac(key: Buffer, ...fields: unknown[]) {
  return createHmac('sha256', key)
    .update(JSON.stringify(['desktop-resume-v1', ...fields]))
    .digest()
}
