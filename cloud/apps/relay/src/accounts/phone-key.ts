import { createHash } from 'node:crypto'

// APIMes Studio: a valid app token attests the phone. The phone's key for merging its re-pairings
// of one desktop (credentials/credential-store.ts) is its lasting install id when it sends one
// (x-apimes-phone-install), else the token's subject, which changes when the token renews (24 h).
const PHONE_INSTALL_ID = /^[A-Za-z0-9_-]{22,64}$/

export async function appKeyOf(
  subject: Promise<string | null>,
  installId: string | undefined
): Promise<{ appAttested: boolean; appKey?: string }> {
  const sub = await subject
  const name =
    installId && PHONE_INSTALL_ID.test(installId)
      ? `install:${installId}`
      : sub === null
        ? null
        : sub
  return {
    appAttested: sub !== null,
    ...(name === null ? {} : { appKey: createHash('sha256').update(name).digest('base64url') })
  }
}
