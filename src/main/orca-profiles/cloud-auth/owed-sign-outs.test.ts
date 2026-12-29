// Signing out offline must not leave a sign-in alive on the server, nor its tokens readable on disk.
import { mkdtempSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '#shared/orca-profiles/constants'
import { setSecretStore } from '#shared/secure-storage/secret-store'
import type { GlobalSettings } from '#shared/settings/global-settings-types'
import { installFakeAppEnvironment } from '../../../../config/scripts/test-runtime/environment/vitest-host-ports-setup'
import type * as ClineConfig from '../../apimes/apimes/apimes-cline-config'
import type * as GooseConfig from '../../apimes/apimes/apimes-goose-config'
import { currentApimesKey } from '../../apimes/apimes/apimes-cloud-account'
import {
  connectApimes,
  connectApimesWithKey,
  forgetApimesDeviceKey,
  takeApimesDeviceKey
} from '../../apimes/apimes/apimes-service'
import { ensureActiveOrcaProfile } from '../../apimes-profiles/profile-index-store'
import { signInCloudSession } from '../cloud-session/profile-cloud-session-owner'
import { OrcaAccountService } from '../orca-account-service'
import { initOrcaProfilePaths } from '../profile-storage-paths'
import { oweSignOut, settleOwedSignOuts, signedInAgain } from './owed-sign-outs'
import { getOrcaCloudAuthConfig } from './profile-cloud-auth-config'
import { linkOrcaProfileToCloud } from './profile-cloud-index'

const net = vi.hoisted(() => ({
  requests: new Array<string>(),
  sealing: true,
  opening: true,
  reply: (_url: string): Response => new Response(null, { status: 500 }),
  models: async (): Promise<Response> => new Response(null, { status: 500 })
}))
// The agents' own config files are the real ones of whoever runs this.
vi.mock('../../apimes/apimes/apimes-agent-providers', () => ({
  refreshApimesAgentConfigs: async (_url: string, load: () => Promise<unknown>) => load(),
  removeApimesAgentConfigs: async () => {}
}))
vi.mock('../../apimes/apimes/apimes-cline-config', async (actual) => ({
  ...(await actual<typeof ClineConfig>()),
  writeClineApimesSettings: async () => {},
  removeClineApimesSettings: async () => {}
}))
vi.mock('../../apimes/apimes/apimes-goose-config', async (actual) => ({
  ...(await actual<typeof GooseConfig>()),
  writeGooseApimesProvider: async () => {},
  removeGooseApimesProvider: async () => {}
}))
vi.mock('../../apimes/apimes/apimes-dsh-overlay', () => ({
  routeDsh: async () => {},
  unrouteDsh: async () => {}
}))
vi.mock('electron', () => ({
  net: {
    fetch: async (url: string) => (url.endsWith('/v1/models') ? net.models() : Response.json({}))
  }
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
  Object.assign(net, { sealing: true, opening: true, models: async () => unavailable() })
  vi.stubEnv('APIMES_STUDIO_CLOUD_API_URL', 'https://auth.example.test')
  vi.stubEnv('APIMES_STUDIO_CLOUD_CLIENT_ID', 'client-sample')
  setSecretStore({
    isEncryptionAvailable: () => net.sealing,
    encryptString: (value) => Buffer.from(Buffer.from(value).toString('hex')),
    decryptString: (cipher) => {
      if (!net.opening) {
        throw new Error('keychain is locked')
      }
      return Buffer.from(cipher.toString(), 'hex').toString()
    },
    describeProtectionGap: () => null,
    describeSealing: () => ({ kind: 'os-keychain' })
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  rmSync(root, { recursive: true, force: true })
})

const offline = () => {
  throw new TypeError('fetch failed')
}
const unavailable = () => new Response('{}', { status: 503 })
const heard = (url: string) =>
  Response.json(url.endsWith('/logout') ? { ok: true } : { revoked: true })

/** The folder under another name has no state in memory, as after a restart. */
function restart(from: string, name: string): string {
  const to = join(root, name)
  renameSync(from, to)
  net.requests = []
  return to
}

const files = (userData: string) => {
  const folder = join(userData, 'apimes-studio-owed-sign-outs')
  return readdirSync(folder).map((name) => readFileSync(join(folder, name), 'utf8'))
}

function signedIn(userData: string) {
  const profileId = ensureActiveOrcaProfile(userData).profile.id
  const cloud = { userId: 'ada', cloudProfileId: 'cp', email: 'ada@example.test', linkedAt: 1 }
  signInCloudSession(profileId, userData, {
    accessToken: 'access-1',
    refreshToken: 'refresh-1',
    expiresAt: 4_000_000_000_000,
    capabilities: { flags: {}, refreshedAt: 1 },
    cloud
  })
  linkOrcaProfileToCloud(profileId, cloud, userData)
  return accountAt(userData, 'sk-device-1')
}

function accountAt(userData: string, deviceKey: string | null) {
  const held = { key: deviceKey }
  const account = new OrcaAccountService({
    openBrowser: async () => {},
    userDataPath: () => userData,
    deviceKey: {
      take: async () => {
        const { key } = held
        held.key = null
        return key ? { revokeEndpoint: 'https://apimes.example.test/revoke', key } : null
      },
      forget: async (key) => {
        held.key = held.key === key ? null : held.key
      }
    }
  })
  return { account, held }
}

it('signs out here at once while offline, and on the server after a restart', async () => {
  const before = join(root, 'before')
  const { account, held } = signedIn(before)
  net.reply = offline
  const { auth } = await account.signOut()
  expect(auth.state).toBe('local')
  expect(auth.cloud).toBeUndefined()
  expect(held.key).toBeNull()
  await settleOwedSignOuts(before)
  expect(net.requests.toSorted()).toEqual([REVOKE, LOGOUT])
  expect(files(before).join()).not.toMatch(/access-1|refresh-1|sk-device-1/)
  expect(account.getAuthStatus().unsentSignOutId).toBeUndefined()

  const after = restart(before, 'after')
  net.reply = (url) =>
    url.endsWith('/logout')
      ? unavailable()
      : Response.json({ error: 'invalid_token' }, { status: 404 })
  await settleOwedSignOuts(after)
  expect(net.requests.toSorted()).toEqual([REVOKE, LOGOUT])

  net.requests = []
  net.reply = heard
  await settleOwedSignOuts(after)
  expect(net.requests).toEqual([LOGOUT])
  expect(files(after)).toEqual([])
  await settleOwedSignOuts(after)
  expect(net.requests).toEqual([LOGOUT])
})

it.each([
  ['a gateway that finds no route', () => new Response('404 page not found', { status: 404 })],
  ['a gateway of its own', () => Response.json({ code: 'NOT_FOUND' }, { status: 404 })],
  ['a proxy that wants a sign-in', () => Response.json({ error: 'login' }, { status: 401 })],
  ['a page in between', () => new Response('<html>Sign in to Wi-Fi</html>')],
  ['another service', () => Response.json({})]
])('does not take the answer of %s for the service', async (_name, reply) => {
  signedIn(root)
  net.reply = reply
  await accountAt(root, 'sk-device-1').account.signOut()
  await settleOwedSignOuts(root)
  net.requests = []
  net.reply = heard
  await settleOwedSignOuts(root)
  expect(net.requests.toSorted()).toEqual([REVOKE, LOGOUT])
})

it('stays signed out and says so when a sign-out can be neither sent nor sealed', async () => {
  const before = join(root, 'before')
  const { account } = signedIn(before)
  net.sealing = false
  net.reply = offline
  await account.signOut()
  await settleOwedSignOuts(before)
  expect(files(before).join()).not.toMatch(/access-1|refresh-1|sk-device-1/)
  expect(account.getAuthStatus()).toMatchObject({
    state: 'local',
    unsentSignOutId: expect.any(String)
  })

  // The key came back with the settings, say.
  const after = restart(before, 'after')
  const back = accountAt(after, 'sk-device-1')
  await settleOwedSignOuts(after)
  expect(back.account.getAuthStatus().unsentSignOutId).toBeDefined()
  const auth = getOrcaCloudAuthConfig()
  if (!auth.configured) {
    throw new Error('config')
  }
  const asked = vi.fn(async () => unavailable())
  vi.stubGlobal('fetch', asked)
  await back.account.signInWithApimesKey(auth.config, 'sk-device-1')
  expect(asked).not.toHaveBeenCalled()
  expect(back.held.key).toBeNull()

  await signedInAgain(after, 'sk-device-1')
  await back.account.signInWithApimesKey(auth.config, 'sk-device-1')
  expect(asked).toHaveBeenCalledOnce()
  expect(back.account.getAuthStatus().unsentSignOutId).toBeUndefined()
})

it('forgets no sign-out for its number or its age', async () => {
  const before = join(root, 'before')
  net.reply = offline
  const keys = Array.from({ length: 25 }, (_, i) => `sk-${i}`)
  for (const key of keys) {
    await oweSignOut(before, { deviceKey: { revokeEndpoint: 'https://a.test/revoke', key } })
  }
  const after = restart(before, 'after')
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 400 * 86_400_000 })
  net.reply = heard
  await settleOwedSignOuts(after).finally(() => vi.useRealTimers())
  const sent = keys.map((key) => `https://a.test/revoke Bearer ${key} `)
  expect(net.requests.toSorted()).toEqual(sent.toSorted())
  expect(files(after)).toEqual([])
})

it('keeps what it cannot open, and sends it once it can', async () => {
  const before = join(root, 'before')
  net.reply = offline
  await signedIn(before).account.signOut()
  await settleOwedSignOuts(before)

  const after = restart(before, 'after')
  net.opening = false
  await oweSignOut(after, { deviceKey: { revokeEndpoint: 'https://a.test/revoke', key: 'sk-2' } })
  await settleOwedSignOuts(after)
  expect(net.requests).toHaveLength(1)

  const later = restart(after, 'later')
  net.opening = true
  net.reply = heard
  await settleOwedSignOuts(later)
  expect(net.requests.toSorted()).toEqual(['https://a.test/revoke Bearer sk-2 ', REVOKE, LOGOUT])
  expect(files(later)).toEqual([])
})

it('says so, once and after a restart, when the service does not know the sign-in', async () => {
  const before = join(root, 'before')
  const { account } = signedIn(before)
  net.reply = (url) =>
    url.endsWith('/logout')
      ? Response.json({ error: 'unknown_refresh_token' }, { status: 401 })
      : unavailable()
  await account.signOut()
  await settleOwedSignOuts(before)
  expect(account.getAuthStatus().unsentSignOutId).toBeDefined()

  const after = restart(before, 'after')
  net.reply = heard
  await settleOwedSignOuts(after)
  expect(net.requests).toEqual([REVOKE])
  expect(accountAt(after, null).account.getAuthStatus().unsentSignOutId).toBeDefined()
})

/** This computer with its real settings, in `userData`. */
function computerAt(userData: string) {
  installFakeAppEnvironment({ getPath: () => userData })
  initOrcaProfilePaths()
  let settings = getDefaultSettings(root)
  const store = {
    getSettings: () => settings,
    updateSettings: (updates: Partial<GlobalSettings>) => (settings = { ...settings, ...updates })
  }
  const account = new OrcaAccountService({
    openBrowser: async () => {},
    userDataPath: () => userData,
    deviceKey: {
      take: async () => takeApimesDeviceKey(store),
      forget: async (key) => forgetApimesDeviceKey(store, key)
    }
  })
  return { store, account }
}

it('keeps a key that is given again while an automatic sign-in looks at it', async () => {
  const before = join(root, 'before')
  const { store, account } = computerAt(before)
  connectApimes(store, 'sk-device-1')
  net.sealing = false
  net.reply = offline
  await account.signOut()
  await settleOwedSignOuts(before)

  const back = computerAt(restart(before, 'after'))
  const auth = getOrcaCloudAuthConfig()
  if (!auth.configured) {
    throw new Error('config')
  }
  const loading = Promise.withResolvers<Response>()
  const asked = Promise.withResolvers<void>()
  net.models = () => {
    asked.resolve()
    return loading.promise
  }
  const connecting = connectApimesWithKey(back.store, 'sk-device-1')
  await asked.promise
  const signIn = vi.fn(async () => unavailable())
  vi.stubGlobal('fetch', signIn)
  await back.account.signInWithApimesKey(auth.config, 'sk-device-1')
  loading.resolve(unavailable())
  await connecting
  expect(currentApimesKey(back.store)).toBe('sk-device-1')
  expect(signIn).toHaveBeenCalledOnce()
})

it('does not end a key that is given again after another sign-in', async () => {
  const { store, account } = computerAt(root)
  signedIn(root)
  connectApimes(store, 'sk-device-1')
  net.reply = offline
  await account.signOut()
  await settleOwedSignOuts(root)

  signedIn(root)
  await connectApimesWithKey(store, 'sk-device-1')
  net.requests = []
  net.reply = heard
  await settleOwedSignOuts(root)
  expect(net.requests).toEqual([LOGOUT])
  expect(currentApimesKey(store)).toBe('sk-device-1')
})

it.each([null, 'sk-device-1'])(
  'says so, once and after a restart, when the sign-in here cannot be opened (key %s)',
  async (key) => {
    const before = join(root, 'before')
    signedIn(before)
    const { account } = accountAt(restart(before, 'closed'), key)
    net.opening = false
    net.reply = heard
    const { auth } = await account.signOut()
    expect(auth).toMatchObject({ state: 'local', unsentSignOutId: expect.any(String) })
    await settleOwedSignOuts(join(root, 'closed'))

    const after = restart(join(root, 'closed'), 'after')
    net.opening = true
    await settleOwedSignOuts(after)
    expect(net.requests).toEqual([])
    expect(files(after).join()).not.toMatch(/access-1|refresh-1|sk-device-1|ciphertext/)
    expect(accountAt(after, null).account.getAuthStatus().unsentSignOutId).toBeDefined()
  }
)
