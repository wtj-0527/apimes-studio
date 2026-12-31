// @orca-isolated-worker
import { expect, it, vi } from 'vitest'
import nacl from 'tweetnacl'
import { DesktopApi, digest } from './desktop-api'
import { DesktopService } from './desktop-pairing'
import { getMainHttpClient } from '../../network/http-client'
import { resetServerClockForTests } from '../../network/server-clock'
import { getOrcaCloudAuthConfig } from '../../orca-profiles/cloud-auth/profile-cloud-auth-config'
import { ElectronSecretStore } from '../../host/electron-secret-store'
import type { OrcaRuntimeRpcServer } from '../../runtime/rpc/server/runtime-rpc'
vi.mock('../../orca-profiles/cloud-auth/active-team-capabilities', () => ({
  getActiveOrcaSessionAccount: () => '1',
  isActiveCloudFlagOn: () => true,
  getActiveCloudCapabilities: () => ({}),
  getActiveOrcaSessionProfile: () => ({ id: 'local', cloud: { userId: '1' } })
}))
vi.mock('../../orca-profiles/cloud-session/profile-cloud-session-store', () => ({
  readStoredTeamPolicySession: async () => ({
    status: 'found',
    session: { accessToken: 'fixture' }
  })
}))
vi.mock('../../orca-profiles/cloud-session/profile-cloud-session-identity', () => ({
  sessionBelongsToProfile: () => true
}))
it.each([-3636, 3636])(
  'signs creation, claim, automatic approval and renewed leases with a %i second local offset',
  async (offset) => {
    const now = 1700000000000
    vi.useFakeTimers({ now: now + offset * 1000 })
    const time = () => now + performance.now()
    vi.spyOn(getMainHttpClient(), 'fetch').mockImplementation(
      async () => new Response(null, { headers: { date: new Date(time()).toUTCString() } })
    )
    const config = getOrcaCloudAuthConfig(
      {
        APIMES_STUDIO_CLOUD_API_URL: 'https://cloud.apimes.com',
        APIMES_STUDIO_CLOUD_CLIENT_ID: 'fixture'
      },
      false,
      false
    )
    if (!config.configured) {
      throw new Error('config')
    }
    function actor() {
      if (!config.configured) {
        throw new Error('config')
      }
      const api = new DesktopApi(
        config.config,
        'unused',
        '1',
        {
          grants: [],
          revocations: [],
          secret: Buffer.from(nacl.sign.keyPair().secretKey).toString('base64')
        },
        'unused',
        new ElectronSecretStore()
      )
      vi.spyOn(api, 'save').mockResolvedValue()
      return api
    }
    const host = actor(),
      guest = actor()
    const hostPublicKeyB64 = Buffer.alloc(32, 1).toString('base64')
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The fixture has no incoming calls, only local identity reads.
    const server = {
      publishedComputerName: async () => 'Studio',
      getE2EEPublicKey: () => hostPublicKeyB64,
      getE2EEKeypair: () => null
    } as OrcaRuntimeRpcServer
    const invitation = { inviteId: 'initial', expiresAt: time() + 600000, code: 'fixture' }
    const pair = {
      ...invitation,
      hostPublicKeyB64,
      hostKey: host.publicKey,
      hostId: digest(hostPublicKeyB64).slice(0, 16),
      deviceId: digest(guest.publicKey),
      deviceKey: guest.publicKey,
      deviceName: 'Laptop',
      grantId: 'grant',
      claimId: 'grant',
      state: 'pending',
      revision: 0
    }
    let claimed = false
    vi.spyOn(getMainHttpClient(), 'fetch').mockImplementation(async (input, request = {}) => {
      const url = new URL(input)
      if (!request.body) {
        return new Response(null, { headers: { date: new Date(time()).toUTCString() } })
      }
      const action = url.pathname.split('/').at(-1)
      const { payload, publicKey, signature } = JSON.parse(String(request.body))
      const body = JSON.parse(Buffer.from(payload, 'base64url').toString())
      const valid = nacl.sign.detached.verify(
        Buffer.from(['apimes-desktop-v1', action, payload].join('\n')),
        Buffer.from(signature, 'base64url'),
        Buffer.from(publicKey, 'base64url')
      )
      if (!valid || Math.abs(time() - body.issuedAt) >= 60000) {
        return Response.json({ error: 'invalid_proof' }, { status: 403 })
      }
      const reply = (value: object) => Response.json({ ...value, serverNow: time() })
      if (action === 'create') {
        return reply(invitation)
      }
      if (action === 'claim' && body.code === invitation.code) {
        claimed = true
        return reply(pair)
      }
      if (action === 'status' && claimed) {
        return reply(pair)
      }
      if (action === 'decide' && body.approve && publicKey === host.publicKey) {
        pair.state = 'approved'
        pair.revision = 1
        return reply(pair)
      }
      if (action === 'lease' && pair.state === 'approved') {
        return reply({ ticket: body.operationId, expiresAt: time() + 30000 })
      }
      throw new Error('unexpected request')
    })
    const service = new DesktopService(host, server)
    const client = new DesktopService(guest, server)
    try {
      const { invite } = await service.command({ action: 'create' })
      expect((await client.command({ action: 'claim', code: invite?.code ?? '' })).state).toBe(
        'pending'
      )
      await vi.advanceTimersByTimeAsync(2000)
      expect(host.local.grants.map((g) => g.grantId)).toEqual(['grant'])
      const lease = () =>
        guest.call<{ ticket: string; expiresAt: number }>('lease', {
          grantId: 'grant',
          revision: 1
        })
      const first = await lease()
      await vi.advanceTimersByTimeAsync(10000)
      const renewed = await lease()
      expect(renewed.ticket).not.toBe(first.ticket)
      expect(renewed.expiresAt - first.expiresAt).toBe(10000)
    } finally {
      service.stop()
      client.stop()
      await vi.advanceTimersByTimeAsync(0)
      resetServerClockForTests()
      vi.restoreAllMocks()
      vi.useRealTimers()
    }
  }
)
