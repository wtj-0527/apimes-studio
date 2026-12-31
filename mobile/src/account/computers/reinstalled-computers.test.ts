import { beforeEach, expect, it, vi } from 'vitest'
import type { ListedComputer } from '../../../../src/shared/connector-computer-contract'
import type { ConnectionState } from '../../transport/connection/connection-state'
import { OFFICE, offerOf, STUDIO } from '../../test-support/account-cloud-fixture'
import { pairingRelay } from '../../test-support/rpc-recording/fixtures/relay-pairing-fixtures'

// The real list, pairing and host store; the sign-in, the service and the socket are stand-ins.

const phone = vi.hoisted(() => ({
  keychain: new Map<string, string>(),
  storage: new Map<string, string>()
}))
const cloud = { list: new Array<ListedComputer>() }
const computer = { isAway: false, installs: new Map<string, object>() }

vi.mock('react-native', () => ({
  Platform: { OS: 'ios', constants: {} },
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) }
}))
vi.mock('expo-constants', () => ({ default: { deviceName: 'Phone' } }))
vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 1,
  getItemAsync: async (key: string) => phone.keychain.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => void phone.keychain.set(key, value),
  deleteItemAsync: async (key: string) => void phone.keychain.delete(key)
}))
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => phone.storage.get(key) ?? null,
    setItem: async (key: string, value: string) => void phone.storage.set(key, value),
    removeItem: async (key: string) => void phone.storage.delete(key),
    multiGet: async (keys: string[]) => keys.map((key) => [key, phone.storage.get(key) ?? null]),
    multiRemove: async (keys: string[]) => keys.forEach((key) => phone.storage.delete(key))
  }
}))
vi.mock('expo-crypto', () => ({
  getRandomBytes: (length: number) => crypto.getRandomValues(new Uint8Array(length)),
  getRandomValues: (array: Uint8Array<ArrayBuffer>) => crypto.getRandomValues(array)
}))
vi.mock('../phone-account', () => ({
  phoneAccount: { load: async () => {}, signInKey: () => 'sign-in', subscribe: () => () => {} }
}))
vi.mock('./computers-service', async (original) => ({
  ...(await original<object>()),
  listComputers: async () => cloud.list,
  askForCode: async () => offerOf(STUDIO.publicKey)
}))
vi.mock('../../transport/rpc/direct-rpc-connect', () => ({
  connect: () => ({ sendRequest: () => Promise.reject(new Error('away')), close: () => {} })
}))
vi.mock('../../pairing/mobile-relay-physical-client', () => ({
  connectMobileRelayForPairing: () => ({ sendRequest: answerPhone, close: () => {} })
}))

/** A computer that takes the phone in. */
async function answerPhone(
  method: string,
  { reqId, installReqId }: { reqId?: string; installReqId?: string } = {}
) {
  if (computer.isAway) {
    throw new Error('away')
  }
  if (method === 'status.get') {
    return { ok: true, result: { capabilities: [] } }
  }
  if (reqId) {
    const installed = {
      v: 1,
      reqId,
      authorizationMode: 'relay-basis',
      currentVersion: 1,
      resumeExpiresAt: Date.now() + 60 * 60_000
    }
    computer.installs.set(reqId, installed)
    return { ok: true, result: installed }
  }
  const { inviteToken: _token, inviteExpiresAt: _expiry, ...relay } = pairingRelay()
  const result = computer.installs.get(installReqId ?? '')
  const state = result ? 'committed' : 'not-found'
  return {
    ok: true,
    result: { v: 1, relay, installStatus: { v: 1, reqId: installReqId, state, result } }
  }
}

/** The signed-in phone with one computer scanned from its QR code. */
async function phoneWith(publicKey: string) {
  const { createPhoneComputers } = await import('./phone-computers')
  const { phoneAccount } = await import('../phone-account')
  const { startPreProfilePairing } = await import('../../pairing/pre-profile-pairing-coordinator')
  const { loadHostCatalog } = await import('../../host-catalog/host-store')
  await startPreProfilePairing({ offer: offerOf(publicKey), timeoutMs: 5_000 }).result
  const phoneComputers = createPhoneComputers(phoneAccount, 'https://computers.example.com')
  phoneComputers.start(
    async () => {},
    async () => {}
  )
  const keys = async () => (await loadHostCatalog()).map((host) => host.publicKeyB64).sort()
  return { phoneComputers, keys, loadHostCatalog }
}

beforeEach(() => {
  vi.stubGlobal('__DEV__', true)
  vi.resetModules()
  phone.keychain.clear()
  phone.storage.clear()
  computer.isAway = false
  return () => vi.unstubAllGlobals()
})

it('goes on as the old host when a computer comes back with its data wiped', async () => {
  const MARK = 'a'.repeat(64)
  const was = { ...OFFICE, name: STUDIO.name, installMark: MARK }
  const now = { ...STUDIO, installMark: MARK }
  const list = (...computers: ListedComputer[]) => (cloud.list = computers)
  const { phoneComputers, keys, loadHostCatalog } = await phoneWith(was.publicKey)
  const { computersToConnect } = await import('./computers-to-connect')
  const { updateHostNameAndEndpoint } = await import('../../host-catalog/host-store')
  const away = () => false
  const home = async (isConnected = away) => {
    await phoneComputers.refresh()
    const { computers } = phoneComputers.getState()
    const { toConnect, replaced } = computersToConnect(
      computers,
      await loadHostCatalog(),
      isConnected
    )
    return { names: toConnect.map(({ name }) => name), replaced: [...replaced] }
  }
  list(was)
  await home()
  const [{ id }] = await loadHostCatalog()
  await updateHostNameAndEndpoint(id, { personalName: 'My studio' })
  const { mutateStoredHosts } = await import('../../host-catalog/host-list-mutation-queue')
  await mutateStoredHosts((hosts) =>
    hosts.map((host) => ({ ...host, lastKnownInstallationId: 'before' }))
  )
  const { HOME_BOT_PINS_KEY } = await import('../../home/bots/home-bot-pins')
  phone.storage.set(HOME_BOT_PINS_KEY, JSON.stringify({ keys: ['install:before\nbot-1'] }))

  // Both running is a copied machine, whichever of the two says so.
  list(was, now)
  expect(await home()).toEqual({ names: ['Studio Mac'], replaced: [] })
  list(now)
  expect(await home(() => true)).toEqual({ names: ['Studio Mac'], replaced: [] })
  expect(await phoneComputers.earlier(now, () => true)).toBeNull()

  expect(await home()).toEqual({ names: ['My studio'], replaced: [id] })
  const earlier = await phoneComputers.earlier(now, away)
  expect(earlier).toMatchObject({ hostId: id, name: 'My studio' })
  const { signal } = new AbortController()
  const open = () => phoneComputers.open(now, signal, undefined, false, earlier)
  // Broken off halfway, the old entry is still what it was.
  computer.isAway = true
  expect(await open()).toEqual({ status: 'failed' })
  expect(await keys()).toEqual([was.publicKey])
  computer.isAway = false
  expect(await open()).toEqual({ status: 'opened', hostId: id })
  expect(await loadHostCatalog()).toMatchObject([
    { id, publicKeyB64: now.publicKey, name: 'My studio', credentialStatus: 'ready' }
  ])
  expect(await home()).toEqual({ names: [], replaced: [] })
  expect(JSON.parse(phone.storage.get(HOME_BOT_PINS_KEY)!)).toMatchObject({
    keys: [`${id}\nlocal\nbot-1`]
  })
})

it('merges an old host without a mark only when its person says so, asking once', async () => {
  const { phoneComputers, keys, loadHostCatalog } = await phoneWith(OFFICE.publicKey)
  const { openListedComputer } = await import('./open-listed-computer')
  const { mutateStoredHosts } = await import('../../host-catalog/host-list-mutation-queue')
  cloud.list = [STUDIO]
  await mutateStoredHosts((hosts) =>
    hosts.map((host) => ({
      ...host,
      lastKnownMachineName: 'Studio Mac',
      lastKnownHostPlatform: 'darwin' as const
    }))
  )
  const [{ id }] = await loadHostCatalog()
  await phoneComputers.refresh()
  const asked: string[] = []
  const tap = (answer: boolean, state: ConnectionState = 'disconnected') => {
    return openListedComputer(STUDIO, {
      computers: phoneComputers,
      connections: {
        acquire: () => null,
        release: () => {},
        getState: () => state,
        isPairingRejected: () => false,
        getRelayHostReachability: () => 'unreachable',
        subscribeHostState: () => () => {},
        refreshHostClient: () => {}
      },
      signal: new AbortController().signal,
      onAsked: () => {},
      askSame: async (name) => {
        asked.push(name)
        return answer
      }
    })
  }
  computer.isAway = true
  // One that is connected is no old entry; a "no" is kept even when connecting then fails.
  await tap(true, 'connected')
  expect(asked).toEqual([])
  await tap(false)
  computer.isAway = false
  expect(await tap(true)).not.toMatchObject({ hostId: id })
  expect(asked).toHaveLength(1)
  expect(await keys()).toEqual([STUDIO.publicKey, OFFICE.publicKey].sort())

  await mutateStoredHosts((hosts) =>
    hosts.flatMap(({ apartFrom: _apart, ...host }) => (host.id === id ? [host] : []))
  )
  expect(await tap(true)).toEqual({ status: 'opened', hostId: id })
  expect([await keys(), asked.length]).toEqual([[STUDIO.publicKey], 2])
})
