import { exportJWK, generateKeyPair, SignJWT, createLocalJWKSet } from 'jose'
import { describe, expect, it } from 'vitest'
import { RELAY_DEFAULT_AUTH_AUDIENCE, type RelayConfig } from '../config.js'
import { createRelayTokenVerifier } from './relay-token-verifier.js'

const issuer = 'https://cloud.apimes.test'

async function setup(audience: string[]) {
  const { privateKey, publicKey } = await generateKeyPair('ES256', { extractable: true })
  const jwks = createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), kid: 'k1', alg: 'ES256' }] })
  const verify = createRelayTokenVerifier({ authIssuer: issuer, authAudience: audience, jwksUrl: `${issuer}/jwks` } as RelayConfig, jwks)
  const token = (aud: string) =>
    new SignJWT({ prof: 'profile-1', relayHostId: 'abcdefghijklmnop', purpose: 'host-control' })
      .setProtectedHeader({ alg: 'ES256', kid: 'k1' })
      .setIssuer(issuer)
      .setAudience(aud)
      .setSubject('user-1')
      .setExpirationTime('5m')
      .sign(privateKey)
  return { verify, token }
}

describe('relay token audience', () => {
  it('defaults to the audience the APIMes backend signs', () => {
    expect(RELAY_DEFAULT_AUTH_AUDIENCE).toBe('apimes-studio-relay')
  })

  it('accepts every configured audience and nothing else', async () => {
    const { verify, token } = await setup(['apimes-studio-relay', 'orca-relay'])
    expect(await verify(await token('apimes-studio-relay'))).toMatchObject({ sub: 'user-1' })
    expect(await verify(await token('orca-relay'))).toMatchObject({ sub: 'user-1' })
    expect(await verify(await token('someone-else'))).toBeNull()
  })

  it('refuses the old audience once it is dropped', async () => {
    const { verify, token } = await setup([RELAY_DEFAULT_AUTH_AUDIENCE])
    expect(await verify(await token('orca-relay'))).toBeNull()
    expect(await verify(await token('apimes-studio-relay'))).not.toBeNull()
  })
})
