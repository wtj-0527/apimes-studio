import { z } from 'zod'
import { isDeviceProofB64, isDevicePublicKeyB64 } from './device-key-proof'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

export const RegisterDeviceKeyParamsSchema = lazyZodSchema(() =>
  z
    .object({
      devicePublicKeyB64: z.string().refine(isDevicePublicKeyB64, 'expected a 32-byte Ed25519 key'),
      // Ed25519 over encodeDeviceProofMessage('register', this connection's v2 transcript hash).
      deviceProofB64: z.string().refine(isDeviceProofB64, 'expected a 64-byte signature'),
      deviceLabel: z.string().max(256).optional(),
      // Session-only keys expire on restart/idle; send only with ephemeral capability because older host params are strict.
      ephemeral: z.literal(true).optional(),
      // APIMes fork layer: the phone app install's lasting random id, so this desktop retires the
      // phone's earlier pairings; sent only to hosts advertising PHONE_INSTALL_ID_RUNTIME_CAPABILITY.
      phoneInstallId: z
        .string()
        .regex(/^[A-Za-z0-9_-]{22,64}$/)
        .optional()
    })
    .strict()
)

export type RegisterDeviceKeyParams = z.infer<typeof RegisterDeviceKeyParamsSchema>

export type RegisterDeviceKeyResult = {
  deviceId: string
  credentialRevision: number
}
