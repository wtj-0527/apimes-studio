// Signing out offline must not leave a sign-in alive on the server, nor its tokens readable on disk.
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setSecretStore } from '#shared/secure-storage/secret-store'
import { ensureActiveOrcaProfile } from '../../apimes-profiles/profile-index-store'
import { signInCloudSession } from '../cloud-session/profile-cloud-session-owner'
import { OrcaAccountService } from '../orca-account-service'
import { settleOwedSignOuts } from './owed-sign-outs'
import { linkOrcaProfileToCloud } from './profile-cloud-index'

const net = vi.hoisted(() => ({
  requests: new Array<string>(),
  reply: (_url: string): Response => new Response(null, { status: 500 })
}))
vi.mock('../../network/main-session-fetch', () => ({
  mainSessionFetch: async (url: string, init: RequestInit) => {
    const token = new Headers(init.headers).get('authorization')
    net.requests.push(`${url} ${token} ${String(init.body ?? '')}`)
    return net.reply(url)
  }
}))

const LOGOUT =
  'https://auth.example.test/v1/desktop/auth/logout Bearer access-1 {"refreshToken":"refresh-1"}'
const REVOKE = 'https://apimes.example.test/revoke Bearer sk-device-1 '

let root = ''
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'owed-sign-outs-'))
  net.requests = []
  vi.stubEnv('APIMES_STUDIO_CLOUD_API_URL', 'https://auth.example.test')
  vi.stubEnv('APIMES_STUDIO_CLOUD_CLIENT_ID', 'client-sample')
  setSecretStore({
    isEncryptionAvailable: () => true,
    encryptString: (value) => Buffer.from(Buffer.from(value).toString('hex')),
    decryptString: (cipher) => Buffer.from(cipher.toString(), 'hex').toString(),
    describeProtectionGap: () => null,
    describeSealing: () => ({ kind: 'os-keychain' })
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(root, { recursive: true, force: true })
})

it('signs out here at once while offline, and on the server after a restart', async () => {
  const before = join(root, 'before')
  const profileId = ensureActiveOrcaProfile(before).profile.id
  const cloud = { userId: 'ada', cloudProfileId: 'cp', email: 'ada@example.test', linkedAt: 1 }
  signInCloudSession(profileId, before, {
    accessToken: 'access-1',
    refreshToken: 'refresh-1',
    expiresAt: 4_000_000_000_000,
    capabilities: { flags: {}, refreshedAt: 1 },
    cloud
  })
  linkOrcaProfileToCloud(profileId, cloud, before)
  net.reply = () => {
    throw new TypeError('fetch failed')
  }
  let key: string | null = 'sk-device-1'
  const account = new OrcaAccountService({
    openBrowser: async () => {},
    userDataPath: () => before,
    deviceKey: {
      take: async () => {
        const taken = key ? { revokeEndpoint: 'https://apimes.example.test/revoke', key } : null
        key = null
        return taken
      },
      forget: async () => {}
    }
  })
  const { auth } = await account.signOut()
  expect(auth.state).toBe('local')
  expect(auth.cloud).toBeUndefined()
  expect(key).toBeNull()
  await settleOwedSignOuts(before)
  expect(net.requests.toSorted()).toEqual([REVOKE, LOGOUT])
  const file = 'apimes-studio-owed-sign-outs.json.enc'
  expect(readFileSync(join(before, file), 'utf8')).not.toMatch(/access-1|refresh-1|sk-device-1/)

  // Another folder has no state in memory, as after a restart.
  const after = join(root, 'after')
  renameSync(before, after)
  net.requests = []
  net.reply = (url) => new Response('{}', { status: url.endsWith('/logout') ? 503 : 404 })
  await settleOwedSignOuts(after)
  expect(net.requests.toSorted()).toEqual([REVOKE, LOGOUT])

  net.requests = []
  net.reply = () => Response.json({ ok: true })
  await settleOwedSignOuts(after)
  expect(net.requests).toEqual([LOGOUT])
  expect(existsSync(join(after, file))).toBe(false)
  await settleOwedSignOuts(after)
  expect(net.requests).toEqual([LOGOUT])
})
