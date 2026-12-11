import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { orcaFileName } from '../../branding/mes-machine-names'

const EpochMsSchema = lazyZodSchema(() =>
  z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)
)

// Use standard Authorization Bearer so iOS/Android HTTP stacks strip credentials on cross-origin redirects.
export const RELAY_PHONE_AUTH_HEADER = 'authorization'
export const encodeRelayPhoneAuthHeader = (credential: string): string => `Bearer ${credential}`
// APIMes Studio: the phone's app token (official app on a genuine device), when it has one.
export const RELAY_PHONE_APP_TOKEN_HEADER = 'x-apimes-app-token'
// APIMes Studio's relay reads these and Orca's names (relay-contract readRelayHeader).
export const RELAY_PHONE_E2EE_HELLO_HEADER = orcaFileName('x-orca-e2ee-hello')
export const RELAY_HOST_DATA_TICKET_HEADER = orcaFileName('x-orca-host-data-ticket')
export const RELAY_HOST_DATA_GENERATION_HEADER = orcaFileName('x-orca-host-data-generation')
export const RELAY_HOST_DATA_E2EE_READY_HEADER = orcaFileName('x-orca-e2ee-ready')
export const RELAY_HOST_DATA_ATTACHED_HEADER = orcaFileName('x-orca-data-attached')
export const RELAY_HOST_DATA_E2EE_READY_FORWARDED_HEADER = orcaFileName(
  'x-orca-e2ee-ready-forwarded'
)

/** A header the relay sent: this app's name, or Orca's from a relay deployed before the rename. */
export function relayResponseHeader(
  headers: Readonly<Record<string, string | string[] | undefined>>,
  name: string
): string | string[] | undefined {
  return headers[name] ?? headers[name.replace(/^x-apimes-studio-/, 'x-orca-')]
}

export const RelayPhoneHelloSchema = lazyZodSchema(() =>
  z.union([
    z
      .object({
        type: z.literal('relay-hello'),
        ok: z.literal(false),
        code: z.number().int().min(4000).max(4999)
      })
      .strict(),
    z
      .object({
        type: z.literal('relay-hello'),
        ok: z.literal(true),
        credentialKind: z.literal('invite'),
        leaseExpiresAt: EpochMsSchema,
        e2eeHelloForwarded: z.boolean().optional()
      })
      .strict(),
    z
      .object({
        type: z.literal('relay-hello'),
        ok: z.literal(true),
        credentialKind: z.literal('resume'),
        leaseExpiresAt: EpochMsSchema,
        acceptedCredentialVersion: z.number().int().positive(),
        acceptedAs: z.enum(['current', 'grace']),
        resumeExpiresAt: EpochMsSchema,
        graceExpiresAt: EpochMsSchema.optional(),
        e2eeHelloForwarded: z.boolean().optional()
      })
      .strict()
  ])
)

export type RelayPhoneHello = z.infer<typeof RelayPhoneHelloSchema>

export const RelayMovedSchema = lazyZodSchema(() =>
  z
    .object({
      type: z.literal('relay-moved'),
      v: z.literal(1),
      cellUrl: z.string().refine((value) => {
        try {
          const parsed = new URL(value)
          return parsed.protocol === 'https:' && parsed.origin === value
        } catch {
          return false
        }
      }),
      assignmentEpoch: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)
    })
    .strict()
)
