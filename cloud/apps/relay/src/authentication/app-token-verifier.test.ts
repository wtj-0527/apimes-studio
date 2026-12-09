import { exportJWK, generateKeyPair, SignJWT, createLocalJWKSet } from 'jose'
import { describe, expect, it } from 'vitest'
import { APP_TOKEN_AUDIENCE, createAppTokenVerifier } from './relay-token-verifier.js'

const issuer = 'https://cloud.apimes.com'

async function setup() {
  const { privateKey, publicKey } = await generateKeyPair('ES256')
  const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'ES256' }
  const verify = createAppTokenVerifier({ authIssuer: issuer }, createLocalJWKSet({ keys: [jwk] }))
  const sign = (claims: Record<string, unknown>, aud = APP_TOKEN_AUDIENCE, exp = '1h') =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: 'ES256', kid: 'k1' })
      .setIssuer(issuer)
      .setAudience(aud)
      .setIssuedAt()
      .setExpirationTime(exp)
      .sign(privateKey)
  return { verify, sign }
}

describe('APIMes app token verifier', () => {
  it('accepts an app-attestation token from APIMes', async () => {
    const { verify, sign } = await setup()
    expect(await verify(await sign({ sub: 'android:key', purpose: 'app-attestation', platform: 'android' }))).toBe(true)
  })

  it('refuses missing, expired, host-control and foreign tokens', async () => {
    const { verify, sign } = await setup()
    expect(await verify(undefined)).toBe(false)
    expect(await verify('not-a-jwt')).toBe(false)
    expect(await verify(await sign({ sub: 'a', purpose: 'app-attestation' }, APP_TOKEN_AUDIENCE, '-1m'))).toBe(false)
    // A desktop's relay token is not an app token.
    expect(await verify(await sign({ sub: '7', purpose: 'host-control' }, 'apimes-studio-relay'))).toBe(false)
    expect(await verify(await sign({ sub: '7', purpose: 'host-control' }))).toBe(false)
    const other = await setup()
    expect(await verify(await other.sign({ sub: 'a', purpose: 'app-attestation' }))).toBe(false)
  })
})
