import { jwtVerify, type JWTVerifyGetKey } from 'jose'
import { z } from 'zod'
import type { RelayConfig } from '../config.js'
import { createStaleIfErrorJWKSet } from './stale-if-error-jwks.js'

const ClaimsSchema = z.object({
  sub: z.string().min(1),
  prof: z.string().min(1),
  org: z.string().min(1).optional(),
  relayHostId: z.string().regex(/^[A-Za-z0-9_-]{16}$/),
  purpose: z.literal('host-control'),
  exp: z.number().int().positive()
})

export type RelayTokenClaims = z.infer<typeof ClaimsSchema>

export function createRelayTokenVerifier(
  config: RelayConfig,
  jwks: JWTVerifyGetKey = createStaleIfErrorJWKSet(new URL(config.jwksUrl))
): (token: string) => Promise<RelayTokenClaims | null> {
  return async (token) => {
    try {
      const verified = await jwtVerify(token, jwks, {
        issuer: config.authIssuer,
        audience: config.authAudience,
        algorithms: ['ES256']
      })
      return ClaimsSchema.parse(verified.payload)
    } catch {
      return null
    }
  }
}

export function readBearer(value: string | undefined): string | null {
  const match = /^Bearer ([^\s]+)$/.exec(value ?? '')
  return match?.[1] ?? null
}

// APIMes Studio app tokens: the phone proved to APIMes that it is the official app on a genuine
// device (iOS App Attest, Android Key Attestation). Same issuer and key set as host-control
// tokens, their own audience and purpose.
export const APP_TOKEN_AUDIENCE = 'apimes-studio-app'

const AppClaimsSchema = z.object({
  sub: z.string().min(1),
  purpose: z.literal('app-attestation'),
  exp: z.number().int().positive()
})

export function createAppTokenVerifier(
  config: Pick<RelayConfig, 'authIssuer'>,
  jwks: JWTVerifyGetKey
): (token: string | undefined) => Promise<boolean> {
  return async (token) => {
    if (!token || token.length > 4096) {
      return false
    }
    try {
      const verified = await jwtVerify(token, jwks, {
        issuer: config.authIssuer,
        audience: APP_TOKEN_AUDIENCE,
        algorithms: ['ES256']
      })
      return AppClaimsSchema.safeParse(verified.payload).success
    } catch {
      return false
    }
  }
}
