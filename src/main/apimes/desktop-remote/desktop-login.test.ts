// @orca-isolated-worker
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import nacl from 'tweetnacl'
import { DesktopApi, digest } from './desktop-api'
import { DesktopAuthorization } from './desktop-authorization'
import { DesktopControl } from './desktop-control'
import { DesktopService } from './desktop-pairing'
import { getMainHttpClient } from '../../network/http-client'
import { resetServerClockForTests } from '../../network/server-clock'
import { getOrcaCloudAuthConfig } from '../../orca-profiles/cloud-auth/profile-cloud-auth-config'
import { ElectronSecretStore } from '../../host/electron-secret-store'
import type { OrcaRuntimeRpcServer } from '../../runtime/rpc/server/runtime-rpc'
import type { OrcaCloudSession } from '../../orca-profiles/cloud-session/profile-cloud-session-store'

const state = vi.hoisted(() => {
  const value: { profile: string; session?: OrcaCloudSession } = { profile: '' }
  return value
})
vi.mock('../../orca-profiles/cloud-auth/active-team-capabilities', () => ({
  getActiveOrcaSessionAccount: () => '1',
  isActiveCloudFlagOn: () => true,
  getActiveCloudCapabilities: () => ({}),
  getActiveOrcaSessionProfile: () => ({
    id: state.profile,
    cloud: { userId: '1', cloudProfileId: 'cloud' }
  })
}))
vi.mock('../../orca-profiles/cloud-session/profile-cloud-session-store', () => ({
  orcaCloudSessionKey: (id: string) => id,
  pendingSessionSave: () => undefined,
  usesDesktopSessionPort: () => false,
  readStoredTeamPolicySession: async () =>
    state.session ? { status: 'found', session: state.session } : { status: 'missing' }
}))
vi.mock('../../orca-profiles/cloud-session/profile-cloud-session-owner', () => ({
  readCloudSession: () =>
    state.session ? { status: 'found', session: state.session } : { status: 'missing' },
  takeCloudSessionTicket: () => 1,
  commitCloudSessionRotation: (...args: OrcaCloudSession[]) => (state.session = args[4]),
  signOutRevokedCloudSession: () => {
    state.session = undefined
    return true
  }
}))

const hour = 3_600_000
let profiles = 0
let service: DesktopService | undefined
beforeEach(() => vi.useFakeTimers({ now: 1_700_000_000_000 }))
afterEach(() => {
  service?.stop()
  resetServerClockForTests()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

function setup(expired: boolean) {
  state.profile = `profile-${++profiles}`
  state.session = {
    accessToken: 'old',
    refreshToken: `refresh-${profiles}`,
    expiresAt: Date.now() + (expired ? -1000 : hour),
    capabilities: { flags: {}, refreshedAt: 1 }
  }
  const auth = getOrcaCloudAuthConfig(
    {
      APIMES_STUDIO_CLOUD_API_URL: 'https://api.invalid',
      APIMES_STUDIO_CLOUD_CLIENT_ID: 'fixture'
    },
    false,
    false
  )
  if (!auth.configured) {
    throw new Error('config')
  }
  const key = Buffer.alloc(32, 1).toString('base64')
  const secret = Buffer.from(nacl.sign.keyPair().secretKey).toString('base64')
  const api = new DesktopApi(
    auth.config,
    'unused',
    '1',
    { grants: [], revocations: [], secret },
    'unused',
    new ElectronSecretStore()
  )
  vi.spyOn(api, 'save').mockResolvedValue()
  const grant = {
    grantId: 'grant',
    hostId: digest(key).slice(0, 16),
    hostKey: api.publicKey,
    hostPublicKeyB64: key,
    deviceKey: 'device',
    deviceId: 'device',
    name: 'fixture'
  }
  api.local.grants.push(grant)
  const calls = { renew: 0, watch: 0, incoming: 0, refresh: 0, lease: 0, revoke: 0 }
  const cloud: {
    accepts: string
    reason: string
    refresh: string
    website: string
    refusal?: [number, string]
  } = { accepts: 'new', reason: 'invalid_token', refresh: 'ok', website: 'up' }
  const tickets: { answer?: () => Response; operations: string[] } = { operations: [] }
  vi.spyOn(getMainHttpClient(), 'fetch').mockImplementation(async (input, init) => {
    const { pathname } = new URL(input)
    if (pathname.endsWith('/refresh')) {
      calls.refresh++
      if (cloud.refresh !== 'ok') {
        return Response.json({ error: 'unavailable' }, { status: 503 })
      }
      return Response.json({
        accessToken: 'new',
        refreshToken: `next-${profiles}`,
        expiresAt: Date.now() + hour,
        cloud: { cloudProfileId: 'cloud', userId: '1', email: 'a@example.com' },
        capabilities: { flags: {}, refreshedAt: 1 }
      })
    }
    const name = pathname.split('/').at(-1)
    const action =
      name === 'lease' || name === 'revoke' || name === 'renew' || name === 'watch'
        ? name
        : 'incoming'
    calls[action]++
    if (cloud.website === 'down') {
      throw new TypeError('fetch failed')
    }
    if (new Headers(init?.headers).get('authorization') !== `Bearer ${cloud.accepts}`) {
      return Response.json({ error: cloud.reason }, { status: 401 })
    }
    if (action === 'renew' || action === 'watch') {
      if (cloud.refusal) {
        return Response.json({ error: cloud.refusal[1] }, { status: cloud.refusal[0] })
      }
      // ast-grep-ignore: test-no-real-time-wait -- fake timers drive it; it stands for the website's long poll.
      await new Promise((resolve) => setTimeout(resolve, action === 'watch' ? 1000 : 0))
      const { payload } = JSON.parse(String(init?.body))
      const asked = JSON.parse(String(Buffer.from(payload, 'base64url')))
      const now = Date.now()
      return Response.json({
        ...asked,
        changed: false,
        side: 'device',
        serverNow: now,
        expiresAt: now + 30_000,
        offlineUntil: now + 300_000,
        planExpiresAt: now + 24 * hour
      })
    }
    if (action === 'lease') {
      const { payload } = JSON.parse(String(init?.body))
      tickets.operations.push(JSON.parse(String(Buffer.from(payload, 'base64url'))).operationId)
      if (tickets.answer) {
        return tickets.answer()
      }
    }
    return Response.json({ grantIds: [], ticket: 'fixture', serverNow: Date.now() })
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the poll only reads the host key.
  const server = { getE2EEKeypair: () => ({ publicKeyB64: key }) } as OrcaRuntimeRpcServer
  return { api, grant, calls, cloud, server, tickets }
}

it.each([true, false])(
  'refreshes a refused login once and keeps asking at the usual pace (expired: %s)',
  async (expired) => {
    const { api, server, calls } = setup(expired)
    service = new DesktopService(api, server)
    await vi.advanceTimersByTimeAsync(500)
    expect(calls).toMatchObject({ refresh: 1, incoming: 2 })
    await vi.advanceTimersByTimeAsync(20_000)
    expect(calls).toMatchObject({ refresh: 1, incoming: 12 })
  }
)

it('does not end a connection because its login expired between two renewals', async () => {
  const { api, calls } = setup(true)
  const lease = { grantId: 'grant', revision: 1 }
  expect(await api.call('lease', lease)).toMatchObject({ ticket: 'fixture' })
  expect(calls).toMatchObject({ refresh: 1, lease: 2 })
})

it.each([
  ['the account is inactive', 'account_inactive', 'ok'],
  ['the refresh keeps failing', 'invalid_token', 'down'],
  ['a refreshed login is refused too', 'invalid_token', 'ok']
])('asks less and less while %s, and at once after a new login', async (_, reason, refresh) => {
  const { api, server, grant, calls, cloud } = setup(true)
  Object.assign(cloud, { accepts: 'none', reason, refresh })
  service = new DesktopService(api, server)
  const open = new DesktopControl(api, { ...grant, grantId: 'open', environmentId: 'desk' })
  service['track'](open.grant, open)
  await vi.advanceTimersByTimeAsync(30 * 60_000)
  // Every 2s this was 900 times.
  expect(calls.incoming).toBeLessThanOrEqual(25)
  expect(calls.refresh).toBeLessThanOrEqual(25)
  expect(open.signal.aborted).toBe(false)
  const before = calls.incoming
  cloud.accepts = 'signed-in'
  state.session = { ...state.session!, accessToken: 'signed-in', expiresAt: Date.now() + hour }
  service.loginChanged()
  await vi.advanceTimersByTimeAsync(0)
  expect(calls.incoming).toBe(before + 1)
  await vi.advanceTimersByTimeAsync(10_000)
  expect(calls.incoming).toBe(before + 6)
})

it('asks again at once after the computer wakes', async () => {
  const { api, server, calls, cloud } = setup(false)
  Object.assign(cloud, { accepts: 'none', reason: 'account_inactive' })
  service = new DesktopService(api, server)
  await vi.advanceTimersByTimeAsync(5 * 60_000)
  const before = calls.incoming
  service.suspend(true)
  service.resume()
  service.networkChanged()
  await vi.advanceTimersByTimeAsync(0)
  expect(calls.incoming).toBe(before + 1)
})

// Losing the request would leave a removed computer paired at the service.
it.each(['a new login', 'waking'])(
  'keeps an unsent removal through a refused login and sends it at once after %s',
  async (recovery) => {
    const { api, server, calls, cloud } = setup(true)
    Object.assign(cloud, { accepts: 'none' })
    // Nobody connects to this computer, so only the removal asks.
    api.local.grants = []
    api.local.revocations.push({ claimId: 'removed' })
    service = new DesktopService(api, server)
    await vi.advanceTimersByTimeAsync(30 * 60_000)
    expect(calls).toMatchObject({ incoming: 0, refresh: expect.any(Number) })
    expect(calls.refresh).toBeGreaterThan(0)
    // Every 2s this was 900 times.
    expect(calls.revoke).toBeLessThanOrEqual(25)
    expect(api.local.revocations).toEqual([{ claimId: 'removed' }])
    const before = calls.revoke
    cloud.accepts = 'signed-in'
    state.session = { ...state.session!, accessToken: 'signed-in', expiresAt: Date.now() + hour }
    if (recovery === 'waking') {
      service.suspend(true)
      service.resume()
    } else {
      service.loginChanged()
    }
    await vi.advanceTimersByTimeAsync(0)
    expect(calls.revoke).toBe(before + 1)
    expect(api.local.revocations).toEqual([])
  }
)

// Taking these for a refusal dropped a working connection; retrying them must not outlast the ticket.
it.each([
  ['empty', ''],
  ['cut short', '{"ticket":"fixture","serverNow":1']
])('asks for a ticket again after an %s answer, until the current one ends', async (_, body) => {
  const { api, grant, cloud, tickets } = setup(false)
  cloud.accepts = 'old'
  tickets.answer = () => new Response(body)
  const control = new DesktopControl(api, grant)
  control['arm'](performance.now() + 30_000)
  control['reconnect']()
  await vi.advanceTimersByTimeAsync(29_999)
  expect(control.signal.aborted).toBe(false)
  expect(tickets.operations.length).toBeGreaterThan(5)
  expect(tickets.operations.length).toBeLessThanOrEqual(12)
  expect(new Set(tickets.operations).size).toBe(tickets.operations.length)
  await vi.advanceTimersByTimeAsync(1)
  expect(control.signal.aborted).toBe(true)
  const asked = tickets.operations.length
  await vi.advanceTimersByTimeAsync(30_000)
  expect(tickets.operations).toHaveLength(asked)
})
it('uses the first readable ticket after an empty answer', async () => {
  const { api, grant, cloud, tickets } = setup(false)
  cloud.accepts = 'old'
  tickets.answer = () => new Response('')
  const control = new DesktopControl(api, grant)
  const connect = vi.fn(async () => {})
  control['connect'] = connect
  control['arm'](performance.now() + 30_000)
  control['reconnect']()
  await vi.advanceTimersByTimeAsync(100)
  const now = Date.now()
  tickets.answer = () =>
    Response.json({
      ticket: 'next',
      serverNow: now,
      expiresAt: now + 30_000,
      planExpiresAt: now + hour
    })
  await vi.advanceTimersByTimeAsync(200)
  expect(connect).toHaveBeenCalledWith(expect.objectContaining({ ticket: 'next' }))
  expect(tickets.operations).toHaveLength(2)
  control.close()
})
it.each([
  ['forbidden', 403],
  ['revoked', 410]
])('ends at once when a ticket is refused: %s', async (error, status) => {
  const { api, grant, cloud, tickets } = setup(false)
  cloud.accepts = 'old'
  tickets.answer = () => Response.json({ error }, { status })
  const control = new DesktopControl(api, grant)
  control['arm'](performance.now() + 30_000)
  control['reconnect']()
  await vi.advanceTimersByTimeAsync(100)
  expect(control.signal.aborted).toBe(true)
  expect(tickets.operations).toHaveLength(1)
})

// Waiting on after the service took the login again left this computer unreachable for up to 5 minutes.
it('asks for incoming connections at once when another request is accepted', async () => {
  const { api, server, calls, cloud } = setup(false)
  Object.assign(cloud, { accepts: 'none', reason: 'account_inactive' })
  service = new DesktopService(api, server)
  await vi.advanceTimersByTimeAsync(30 * 60_000)
  const before = calls.incoming
  await expect(api.call('lease', {})).rejects.toThrow('account_inactive')
  await vi.advanceTimersByTimeAsync(0)
  expect(calls.incoming).toBe(before)
  cloud.accepts = 'old'
  await api.call('lease', {})
  await vi.advanceTimersByTimeAsync(0)
  expect(calls.incoming).toBe(before + 1)
  await vi.advanceTimersByTimeAsync(10_000)
  expect(calls.incoming).toBe(before + 6)
})

function directLink(api: DesktopApi) {
  const ends: string[] = []
  const link = new DesktopAuthorization(
    api.authority,
    'grant',
    'session',
    'device',
    () => 'direct',
    (reason) => ends.push(reason)
  )
  link.start()
  return { link, ends }
}

// A link that is already direct may outlast the website by 300s, and by nothing else.
it('keeps a direct link for 300 seconds without the website', async () => {
  const { api, cloud } = setup(false)
  cloud.accepts = 'old'
  const { link, ends } = directLink(api)
  await vi.advanceTimersByTimeAsync(500)
  expect(link.online).toBe(true)
  cloud.website = 'down'
  await vi.advanceTimersByTimeAsync(299_000)
  expect(link.live).toBe(true)
  await vi.advanceTimersByTimeAsync(1500)
  expect(link.live).toBe(false)
  expect(ends).toEqual(['authorization_expired'])
})

it.each<[string, [number, string] | undefined]>([
  ['signing out here', undefined],
  ['signing out on the other computer, or removing it', [410, 'revoked']],
  ['the plan ending', [402, 'studio_plan_required']],
  ['the account being blocked', [401, 'account_inactive']],
  ['a refusal', [403, 'forbidden']]
])('ends a direct link at once after %s', async (_, refusal) => {
  const { api, cloud } = setup(false)
  cloud.accepts = 'old'
  const { link, ends } = directLink(api)
  await vi.advanceTimersByTimeAsync(5000)
  expect(link.live).toBe(true)
  if (refusal) {
    cloud.refusal = refusal
  } else {
    state.session = undefined
  }
  await vi.advanceTimersByTimeAsync(2000)
  expect(link.live).toBe(false)
  expect(ends).toHaveLength(1)
})

it.each(['while asking', 'while the website is away'])(
  'keeps a direct link when its one-hour login ends %s',
  async (when) => {
    const { api, cloud, calls } = setup(false)
    cloud.accepts = 'old'
    const { link, ends } = directLink(api)
    await vi.advanceTimersByTimeAsync(hour - 90_000)
    if (when !== 'while asking') {
      cloud.website = 'down'
      cloud.refresh = 'down'
    }
    await vi.advanceTimersByTimeAsync(29_000)
    cloud.accepts = 'new'
    await vi.advanceTimersByTimeAsync(120_000)
    Object.assign(cloud, { website: 'up', refresh: 'ok' })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(link.online).toBe(true)
    expect(ends).toEqual([])
    expect(calls.refresh).toBeGreaterThan(0)
  }
)
