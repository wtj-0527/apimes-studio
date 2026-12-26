import { createHmac, randomBytes } from 'node:crypto'
export const resumeSecret = () => randomBytes(32).toString('base64url')
export function validSecret(value: unknown): value is string {
  return typeof value === 'string' && /^[\w-]{43}$/.test(value)
}
export function mac(key: Buffer, ...fields: unknown[]) {
  return createHmac('sha256', key)
    .update(JSON.stringify(['desktop-resume-v1', ...fields]))
    .digest()
}
