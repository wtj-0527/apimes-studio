// What one computer of an account signs to ask another to open. The signature binds the code sealed in
// the answer to the asker's device key, which the computer asked then requires of whoever claims it.
import * as z from 'zod'
import nacl from 'tweetnacl'
import { lazyZodSchema } from '#shared/schema/lazy-zod-schema'
import type { SignedComputerAsk } from '#shared/connector-computer-contract'

// The cloud keeps an ask two minutes; both clocks follow the server's.
const OLDEST_MS = 150_000
const NEWEST_MS = 60_000

const AskPayload = lazyZodSchema(() =>
  z.strictObject({
    v: z.literal(1),
    userId: z.string().min(1).max(128),
    /** The key of the computer asked. */
    to: z.string().min(1).max(64),
    sealKey: z.string().regex(/^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/),
    nonce: z.string().min(16).max(64),
    issuedAt: z.number().int(),
    /** The asker was told that connecting starts the Studio trial. */
    trial: z.boolean(),
    mark: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    /** The website's word that the signing key is a sign-in's of this account. */
    pass: z.string().min(1).max(3000).optional(),
    name: z.string().max(200)
  })
)
export type AskPayload = z.infer<typeof AskPayload>

const signedBytes = (payload: string) => Buffer.from(`apimes-computer-open-v1\n${payload}`)

export function signAsk(
  asker: { publicKey: string; sign: (input: Uint8Array) => Uint8Array },
  ask: AskPayload
): SignedComputerAsk {
  const payload = Buffer.from(JSON.stringify(ask)).toString('base64url')
  return {
    payload,
    deviceKey: asker.publicKey,
    signature: Buffer.from(asker.sign(signedBytes(payload))).toString('base64url')
  }
}

/** The ask, or null unless its device key signed it, just now, for this account and computer. */
export function readAsk(
  { payload, deviceKey, signature }: SignedComputerAsk,
  expected: { userId: string; to: string; now: number }
): AskPayload | null {
  try {
    const signed = nacl.sign.detached.verify(
      signedBytes(payload),
      Buffer.from(signature, 'base64url'),
      Buffer.from(deviceKey, 'base64url')
    )
    const ask = signed
      ? AskPayload.safeParse(JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))).data
      : undefined
    return ask &&
      ask.userId === expected.userId &&
      ask.to === expected.to &&
      ask.issuedAt >= expected.now - OLDEST_MS &&
      ask.issuedAt <= expected.now + NEWEST_MS
      ? ask
      : null
  } catch {
    return null
  }
}
