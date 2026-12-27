// @orca-isolated-worker -- uses the inline environment store and closes the process-wide owner.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import type { OrcaRuntimeRpcServer } from '../../runtime/rpc/server/runtime-rpc'
import type { AuthenticatedRuntimeChannelEvents } from '../../../shared/remote-runtime/control/remote-runtime-authenticated-channel'
import {
  addEnvironmentFromPairingCode,
  listEnvironments
} from '../../../shared/remote-runtime/host-store/runtime-environment-store'
import {
  closeEnvironmentStore,
  useInlineEnvironmentStoreForCli
} from '../../../shared/remote-runtime/host-store/runtime-environment-store-worker-client'
import { DesktopApi, digest, type Grant } from './desktop-api'
import { desktopChannel, desktopLinks } from './desktop-links'
import { DesktopService } from './desktop-pairing'
import { installDesktopRemote } from './desktop-service'

const root = vi.hoisted(() => ({ path: '' }))
vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  return {
    BrowserWindow: { getAllWindows: () => [] },
    app: new EventEmitter(),
    powerMonitor: new EventEmitter(),
    ipcMain: { handle() {}, removeHandler() {} }
  }
})
vi.mock('../../orca-profiles/cloud-auth/active-team-capabilities', () => ({
  getActiveOrcaSessionAccount: () => '1',
  isActiveCloudFlagOn: () => true,
  getActiveCloudCapabilities: () => ({}),
  onTeamCapabilitiesInvalidated: () => () => {}
}))
vi.mock('../../orca-profiles/cloud-auth/profile-cloud-auth-config', () => ({
  getOrcaCloudAuthConfig: () => ({ configured: true, config: {} })
}))
vi.mock('../../ipc/runtime-environments/catalog/runtime-environment-registry-root', () => ({
  getRuntimeEnvironmentRegistryRoot: () => root.path
}))

const key = (seed: number) => Buffer.alloc(32, seed).toString('base64')
const urlKey = (seed: number) => Buffer.alloc(32, seed).toString('base64url')
const deviceKey = urlKey(3)
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: pairing reads only these accessors.
const server = {
  publishedComputerName: async () => 'Air',
  getE2EEPublicKey: () => key(9),
  getE2EEKeypair: () => null,
  getMobileSocketWiring: () => null
} as unknown as OrcaRuntimeRpcServer

function grant(grantId: string, host: number, environmentId?: string): Grant {
  return {
    grantId,
    environmentId,
    name: 'Mini',
    deviceKey,
    deviceId: digest(deviceKey),
    hostKey: urlKey(2),
    hostPublicKeyB64: key(host),
    hostId: digest(key(host)).slice(0, 16)
  }
}

function fakeApi(grants: Grant[], claimHost = 1) {
  const local: DesktopApi['local'] = { secret: '', grants, revocations: [] }
  const revoked: unknown[] = []
  const login = { refused: false }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: in-memory session API that never opens a transport.
  const api = {
    local,
    publicKey: deviceKey,
    current: () => true,
    save: async () => {},
    call: async (action: string, data: object) => {
      if (action === 'claim' || action === 'status') {
        const { name, ...claim } = grant('new', claimHost)
        return { ...claim, claimId: 'new', hostName: name, state: 'approved', revision: 1 }
      }
      if (action === 'revoke') {
        revoked.push(data)
        if (login.refused) {
          throw new Error('account_inactive')
        }
      }
      return {}
    }
  } as unknown as DesktopApi
  return { api, local, revoked, login }
}

const savedMini = () =>
  addEnvironmentFromPairingCode(root.path, {
    name: 'Mini',
    pairingCode: '',
    desktop: { id: 'first', grantId: 'old', hostPublicKeyB64: key(1) }
  })

const linkedMini = () =>
  addEnvironmentFromPairingCode(root.path, {
    name: 'Mini',
    pairingCode: Buffer.from(
      JSON.stringify({
        v: 2,
        endpoint: 'ws://192.168.1.9:7331',
        deviceToken: 'sample-token',
        publicKeyB64: key(1),
        scope: 'runtime'
      })
    ).toString('base64url')
  })
const claim = (environmentId?: string) =>
  ({ action: 'claim', code: 'code', environmentId }) as const

let service: DesktopService | undefined
beforeAll(useInlineEnvironmentStoreForCli)
afterAll(closeEnvironmentStore)
beforeEach(async () => {
  root.path = await mkdtemp(join(tmpdir(), 'desktop-repair-'))
})
afterEach(async () => {
  service?.stop()
  desktopLinks.shutdown?.()
  vi.restoreAllMocks()
  await rm(root.path, { recursive: true, force: true })
})

it('reports a paired computer as revoked only once its saved grants are loaded', async () => {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a refused dial reads no event.
  const events = {} as AuthenticatedRuntimeChannelEvents
  const code = (environmentId: string) => {
    const opened = desktopChannel(environmentId, key(1), [])(events)
    return opened.ok ? 'open' : opened.error.code
  }
  expect(code('desk')).toBe('unavailable')
  const loading = Promise.withResolvers<DesktopApi>()
  vi.spyOn(DesktopApi, 'open').mockReturnValue(loading.promise)
  const retried = vi.fn<(id: string) => void>()
  desktopLinks.retryScheduled = retried
  installDesktopRemote(server, root.path)
  expect(code('desk')).toBe('unavailable')
  loading.resolve(fakeApi([grant('old', 1, 'desk')]).api)
  await vi.waitFor(() => expect(retried).toHaveBeenCalledWith('desk'))
  expect(code('removed')).toBe('relay_credential_unavailable')
})

it.each([true, false])(
  're-pairs a saved computer in place (chosen by the user: %s) and survives a late refusal of the old grant',
  async (chosen) => {
    const mini = await savedMini()
    const old = grant('old', 1, mini.id)
    const { api, local, revoked } = fakeApi([old])
    service = new DesktopService(api, server)
    const result = await service.command({
      action: 'claim',
      code: 'code',
      environmentId: chosen ? mini.id : undefined
    })
    expect(result).toMatchObject({ environmentId: mini.id, repaired: true })
    expect(local.grants.map((row) => row.grantId)).toEqual(['new'])
    await vi.waitFor(() => expect(revoked).toEqual([{ claimId: 'old' }]))
    await service['forget'](old)
    const saved = await listEnvironments(root.path)
    expect(saved).toMatchObject([{ id: mini.id, name: 'Mini', pairedDeviceId: 'desktop:new' }])
    expect(saved[0]!.pairingRevision).toBeGreaterThan(mini.pairingRevision!)
  }
)

it('keeps the saved pairing when the code is from another computer', async () => {
  const mini = await savedMini()
  const { api, local } = fakeApi([grant('old', 1, mini.id)], 5)
  service = new DesktopService(api, server)
  await expect(
    service.command({ action: 'claim', code: 'code', environmentId: mini.id })
  ).rejects.toThrow('different_computer')
  expect(local.grants.map((row) => row.grantId)).toEqual(['old'])
  expect(await listEnvironments(root.path)).toMatchObject([{ pairedDeviceId: 'desktop:old' }])
})

it('leaves an access link pairing alone when the code is added without Re-pair', async () => {
  const mini = await linkedMini()
  const { api, local } = fakeApi([])
  service = new DesktopService(api, server)
  await expect(service.command(claim())).rejects.toThrow('duplicate')
  expect(local.grants).toEqual([])
  expect(await listEnvironments(root.path)).toEqual([mini])
})

it('keeps the access link when the new pairing cannot be saved', async () => {
  const mini = await linkedMini()
  const { api, local } = fakeApi([])
  api.save = vi.fn(async () => {}).mockRejectedValueOnce(new Error('storage'))
  service = new DesktopService(api, server)
  await expect(service.command(claim(mini.id))).rejects.toThrow('storage')
  expect(local.grants).toEqual([])
  expect(await listEnvironments(root.path)).toEqual([mini])
})

it.each(['fails', 'is refused', 'is cut short by a restart'])(
  'goes back to the access link when the first connection %s',
  async (how) => {
    const mini = await linkedMini()
    const { api, local, revoked } = fakeApi([])
    service = new DesktopService(api, server)
    expect(await service.command(claim(mini.id))).toMatchObject({ repaired: true })
    expect(await listEnvironments(root.path)).toMatchObject([{ pairedDeviceId: 'desktop:new' }])
    if (how === 'is cut short by a restart') {
      service['stopped'] = true
      service['first'].get('new')?.finish()
      service = new DesktopService(api, server)
    } else {
      if (how === 'is refused') {
        void service['forget'](local.grants[0]!)
      }
      expect(await service.command({ action: 'finishFirst', id: 'new' })).toMatchObject({
        restored: true
      })
      await vi.waitFor(() => expect(revoked).toContainEqual({ claimId: 'new' }))
    }
    await vi.waitFor(() => expect(local.grants).toEqual([]))
    const [restored] = await listEnvironments(root.path)
    expect(restored).toEqual({
      ...mini,
      updatedAt: expect.any(Number),
      pairingRevision: expect.any(Number)
    })
    expect(restored!.pairingRevision).toBeGreaterThan(mini.pairingRevision!)
  }
)

it('replaces the access link for good once the first connection works', async () => {
  const mini = await linkedMini()
  const { api, local } = fakeApi([])
  service = new DesktopService(api, server)
  await service.command(claim(mini.id))
  service['connected']('new', 'peer')
  expect((await service.command({ action: 'finishFirst', id: 'new' })).restored).toBeUndefined()
  expect(local.grants).toMatchObject([{ grantId: 'new', environmentId: mini.id }])
  expect(local.grants[0]).not.toHaveProperty('replacedLink')
  expect(await listEnvironments(root.path)).toMatchObject([
    { id: mini.id, name: 'Mini', pairedDeviceId: 'desktop:new' }
  ])
})

it('keeps the earlier account pairing when the computer sleeps while the new one is saved', async () => {
  const mini = await savedMini()
  const { api, local, revoked } = fakeApi([grant('old', 1, mini.id)])
  service = new DesktopService(api, server)
  const sleeping = service
  api.save = vi
    .fn(async () => {})
    .mockImplementationOnce(async () => {
      sleeping.suspend(true)
    })
  await expect(service.command(claim(mini.id))).rejects.toThrow('forbidden')
  service.resume()
  service['drain']()
  await vi.waitFor(() => expect(revoked).toEqual([{ claimId: 'new' }]))
  expect(local.grants.map((row) => row.grantId)).toEqual(['old'])
  expect(await listEnvironments(root.path)).toMatchObject([
    { id: mini.id, pairedDeviceId: 'desktop:old' }
  ])
})

it('leaves a newer pairing alone when an unfinished re-pair is given up', async () => {
  const mini = await savedMini()
  const link = { ...mini, pairedDeviceId: undefined }
  const { api, local } = fakeApi([{ ...grant('stale', 1, mini.id), replacedLink: link }])
  service = new DesktopService(api, server)
  await vi.waitFor(() => expect(local.grants).toEqual([]))
  expect(await listEnvironments(root.path)).toEqual([mini])
})

it('keeps the computer when it connects while its access link is being put back', async () => {
  const mini = await linkedMini()
  const { api, local } = fakeApi([])
  service = new DesktopService(api, server)
  await service.command(claim(mini.id))
  const undone = service['forget'](local.grants[0]!)
  service['connected']('new', 'peer')
  await undone
  expect(local.grants).toEqual([])
  expect(await listEnvironments(root.path)).toMatchObject([
    { id: mini.id, endpoints: mini.endpoints }
  ])
})

it('reports a failed restore and puts the access link back on the next try', async () => {
  const mini = await linkedMini()
  const { api, local } = fakeApi([])
  service = new DesktopService(api, server)
  await service.command(claim(mini.id))
  const store = join(root.path, 'apimes-studio-environments.json')
  const contents = await readFile(store)
  await writeFile(store, 'unreadable')
  const result = await service.command({ action: 'finishFirst', id: 'new' })
  expect(result).toEqual({ enabled: true, error: 'storage' })
  expect(local.grants).toMatchObject([{ grantId: 'new', replacedLink: { id: mini.id } }])
  await writeFile(store, contents)
  service.stop()
  service = new DesktopService(api, server)
  await vi.waitFor(() => expect(local.grants).toEqual([]))
  expect(await listEnvironments(root.path)).toMatchObject([
    { id: mini.id, endpoints: mini.endpoints }
  ])
})

// Revoking the old grant before the new one is saved would lose the pairing if saving then failed.
it.each(['the wait for a login', 'a new login', 'an accepted request', 'waking'])(
  'does not revoke the old pairing during %s until the new one is saved',
  async (event) => {
    const mini = await savedMini()
    const old = { claimId: 'old' }
    const { api, local, revoked, login } = fakeApi([grant('old', 1, mini.id)])
    service = new DesktopService(api, server)
    login.refused = true
    local.revocations.push({ claimId: 'other' })
    service['drain']()
    await vi.waitFor(() => expect(service!['login'].active).toBe(true))
    const saving = Promise.withResolvers<void>()
    api.save = vi.fn(async () => {}).mockImplementationOnce(() => saving.promise)
    const claimed = service.command(claim(mini.id))
    void claimed.catch(() => {})
    await vi.waitFor(() => expect(local.revocations).toContainEqual(old))
    revoked.length = 0
    login.refused = event === 'the wait for a login'
    if (event === 'the wait for a login') {
      service['poll']()
      service['drain']()
    } else if (event === 'a new login') {
      service.loginChanged()
    } else if (event === 'an accepted request') {
      api.accepted?.()
    } else {
      service.suspend(true)
      service.resume()
    }
    await vi.waitFor(() => expect(revoked).toContainEqual({ claimId: 'other' }))
    expect(revoked).not.toContainEqual(old)
    saving.resolve()
    if (event === 'waking') {
      await expect(claimed).rejects.toThrow('forbidden')
      service['drain']()
      expect(revoked).not.toContainEqual(old)
      expect(local.grants.map((row) => row.grantId)).toEqual(['old'])
      return
    }
    await claimed
    await vi.waitFor(() => expect(revoked).toContainEqual(old))
    if (login.refused) {
      expect(local.revocations).toContainEqual(old)
      login.refused = false
      service.loginChanged()
    }
    await vi.waitFor(() => expect(local.revocations).toEqual([]))
    expect(local.grants.map((row) => row.grantId)).toEqual(['new'])
  }
)
