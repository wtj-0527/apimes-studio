import { describe, expect, it, vi } from 'vitest'
import { OrcaCloudRequestError } from '../../orca-profiles/cloud-auth/profile-cloud-client'
import { apimesKeySessionEndpoint, exchangeApimesKeySession } from './apimes-cloud-sign-in'

const config = { apiBaseUrl: 'https://cloud.apimes.com' }

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  })
}

describe('APIMes key session', () => {
  it('posts the device key to the account origin and reads a session', async () => {
    expect(apimesKeySessionEndpoint(config)).toBe(
      'https://cloud.apimes.com/v1/desktop/auth/key-session'
    )
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      json(200, {
        accessToken: 'sca_1',
        refreshToken: 'scr_1',
        expiresAt: 1_900_000_000_000,
        cloud: { cloudProfileId: 'apimes-7', userId: '7', email: 'o@example.com' },
        capabilities: { flags: {} }
      })
    )
    const session = await exchangeApimesKeySession(config, 'sk-device', 'p1', fetchImpl)
    expect(session.cloud.cloudProfileId).toBe('apimes-7')
    const [url, init] = fetchImpl.mock.calls[0] ?? []
    expect(url).toBe('https://cloud.apimes.com/v1/desktop/auth/key-session')
    expect(init?.headers).toMatchObject({ authorization: 'Bearer sk-device' })
    expect(init?.redirect).toBe('error')
    expect(JSON.parse(String(init?.body))).toMatchObject({ localProfileId: 'p1' })
  })

  it('reports the server refusal (a key that is not a device key)', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => json(403, { error: 'not_a_device_key' }))
    await expect(exchangeApimesKeySession(config, 'sk-x', 'p1', fetchImpl)).rejects.toMatchObject({
      statusCode: 403,
      errorCode: 'not_a_device_key'
    })
    await expect(exchangeApimesKeySession(config, 'sk-x', 'p1', fetchImpl)).rejects.toBeInstanceOf(
      OrcaCloudRequestError
    )
  })
})
