// @orca-isolated-worker -- uses the inline environment store and closes the process-wide owner.
import { mkdtemp, rm } from 'node:fs/promises'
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
      }
      return {}
    }
  } as unknown as DesktopApi
  return { api, local, revoked }
}

const savedMini = () =>
  addEnvironmentFromPairingCode(root.path, {
    name: 'Mini',
    pairingCode: '',
    desktop: { id: 'first', grantId: 'old', hostPublicKeyB64: key(1) }
  })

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
