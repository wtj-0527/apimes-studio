import { beforeEach, expect, it, vi } from 'vitest'
import type { ListedComputer } from '../../../../src/shared/connector-computer-contract'
import type { ConnectionState } from '../../transport/connection/connection-state'
import { OFFICE, offerOf, STUDIO } from '../../test-support/account-cloud-fixture'
import { pairingRelay } from '../../test-support/rpc-recording/fixtures/relay-pairing-fixtures'

// The real list, pairing and host store; the sign-in, the service and the socket are stand-ins.

const phone = vi.hoisted(() => ({
  keychain: new Map<string, string>(),
  storage: new Map<string, string>(),
  refusesWrite: (_key: string): boolean => false,
  shares: {
    files: new Map<string, string>(),
    list: async () => [...phone.shares.files.keys()].filter((id) => id !== 'index'),
    read: async (id: string) => phone.shares.files.get(id) ?? null,
    write: async (id: string, value: string) => void phone.shares.files.set(id, value)
  }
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
    setItem: async (key: string, value: string) => {
      if (phone.refusesWrite(key)) {
        throw new Error('storage is full')
      }
      phone.storage.set(key, value)
    },
    removeItem: async (key: string) => void phone.storage.delete(key),
    multiGet: async (keys: string[]) => keys.map((key) => [key, phone.storage.get(key) ?? null]),
    getAllKeys: async () => [...phone.storage.keys()],
    multiRemove: async (keys: string[]) => keys.forEach((key) => phone.storage.delete(key))
  }
}))
vi.mock('expo-file-system', () => ({}))
vi.mock('expo-modules-core', () => ({ requireOptionalNativeModule: () => phone.shares }))
vi.mock('../../../modules/apimes-mobile-web-shell/src/index', () => ({}))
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
      resumeExpiresAt: 4_102_444_800_000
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

/** Runs the clock until it settles: a pairing that fails waits before it tries again. */
async function finish<T>(work: Promise<T>): Promise<T> {
  let isSettled = false
  const settled = () => void (isSettled = true)
  work.then(settled, settled)
  while (!isSettled) {
    await vi.advanceTimersByTimeAsync(250)
  }
  return work
}

const OLD_KEY = OFFICE.publicKey
const NEW_KEY = STUDIO.publicKey

/** The signed-in phone with these computers scanned from their QR codes, each named by its system. */
async function phoneWith(...publicKeys: string[]) {
  const { createPhoneComputers } = await import('./phone-computers')
  const { phoneAccount } = await import('../phone-account')
  const { startPreProfilePairing } = await import('../../pairing/pre-profile-pairing-coordinator')
  const { loadHostCatalog, removeHost } = await import('../../host-catalog/host-store')
  const { mutateStoredHosts } = await import('../../host-catalog/host-list-mutation-queue')
  const name = () =>
    mutateStoredHosts((hosts) =>
      hosts.map((host) => ({
        ...host,
        name: host.personalName ?? STUDIO.name,
        lastKnownMachineName: STUDIO.name,
        lastKnownHostPlatform: 'darwin' as const
      }))
    )
  for (const publicKey of publicKeys) {
    await finish(startPreProfilePairing({ offer: offerOf(publicKey), timeoutMs: 5_000 }).result)
  }
  await name()
  const phoneComputers = createPhoneComputers(phoneAccount, 'https://computers.example.com')
  const start = () =>
    phoneComputers.start(
      async () => {},
      async () => {},
      removeHost
    )
  start()
  const byKey = async (publicKey: string) =>
    (await loadHostCatalog()).find((host) => host.publicKeyB64 === publicKey)
  const keys = async () => (await loadHostCatalog()).map((host) => host.publicKeyB64).sort()
  const asked: string[] = []
  /** Taps the listed new computer; the old one is not connected. */
  const tap = async (answer: boolean | null) => {
    const { openListedComputer } = await import('./open-listed-computer')
    const { hostId: newId } = (await phoneComputers.known(STUDIO)) ?? {}
    return finish(
      openListedComputer(STUDIO, {
        computers: phoneComputers,
        connections: {
          acquire: () => null,
          release: () => {},
          getState: (id): ConnectionState => (id === newId ? 'connected' : 'disconnected'),
          isPairingRejected: () => false,
          getRelayHostReachability: () => 'unreachable',
          subscribeHostState: () => () => {},
          refreshHostClient: () => {}
        },
        signal: new AbortController().signal,
        onAsked: () => {},
        askSame: async (old) => {
          asked.push(old)
          return answer
        }
      })
    )
  }
  return { phoneComputers, start, keys, byKey, loadHostCatalog, mutateStoredHosts, asked, tap }
}

/** What a person leaves on the phone for one computer. */
async function leaveWorkOn(hostId: string) {
  const { workspaceScopedKey } =
    await import('../../mobile-web-shell/page-storage/page-storage-keys')
  const { appKey } = await import('../../storage/app-storage-names')
  const drafts = (id: string) => workspaceScopedKey(appKey('terminalDrafts:'), id, 'repo::/app')
  const pins = (id: string) => appKey(`pins:${id}`)
  const read = (key: string) => JSON.parse(phone.storage.get(key) ?? 'null')
  const draft = (id: string, text: string) =>
    phone.storage.set(drafts(id), JSON.stringify({ chatDrafts: { tab: { text } } }))
  draft(hostId, 'half a message')
  phone.storage.set(pins(hostId), JSON.stringify(['repo::/app']))
  return {
    draft,
    pin: (id: string, ...worktrees: string[]) =>
      phone.storage.set(pins(id), JSON.stringify(worktrees)),
    draftOf: (id: string) => read(drafts(id))?.chatDrafts.tab.text,
    pinsOf: (id: string) => read(pins(id))
  }
}

beforeEach(() => {
  vi.stubGlobal('__DEV__', true)
  vi.resetModules()
  phone.keychain.clear()
  phone.storage.clear()
  phone.refusesWrite = () => false
  phone.shares.files.clear()
  computer.isAway = false
  cloud.list = [STUDIO]
  vi.useFakeTimers()
  return () => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  }
})

it('merges two paired entries when their person says so, losing nothing of either', async () => {
  const app = await phoneWith(OLD_KEY, NEW_KEY)
  const [old, now] = [(await app.byKey(OLD_KEY))!, (await app.byKey(NEW_KEY))!]
  const { updateHostNameAndEndpoint } = await import('../../host-catalog/host-store')
  await updateHostNameAndEndpoint(old.id, { personalName: 'My studio' })
  await app.mutateStoredHosts((hosts) =>
    hosts.map((host) =>
      host.id === old.id ? { ...host, lastKnownInstallationId: 'before' } : host
    )
  )
  const work = await leaveWorkOn(old.id)
  work.draft(now.id, 'a newer one')
  work.pin(now.id, 'repo::/new')
  const { HOME_BOT_PINS_KEY } = await import('../../home/bots/home-bot-pins')
  phone.storage.set(HOME_BOT_PINS_KEY, JSON.stringify({ keys: ['install:before\nbot-1'] }))
  const chat = {
    hostId: old.id,
    computer: 'Mac',
    worktreeId: 'w',
    sessionId: 's',
    title: '',
    used: 1
  }
  phone.shares.files.set('index', JSON.stringify([chat]))

  // Nothing is merged, or asked for good, while its person has said nothing.
  expect(await app.tap(null)).toEqual({ status: 'opened', hostId: now.id })
  expect(await app.keys()).toEqual([NEW_KEY, OLD_KEY].sort())

  expect(await app.tap(true)).toEqual({ status: 'opened', hostId: now.id })
  expect(app.asked).toEqual(['My studio', 'My studio'])
  expect(await app.loadHostCatalog()).toMatchObject([
    { id: now.id, publicKeyB64: NEW_KEY, name: 'My studio', credentialStatus: 'ready' }
  ])
  expect(work.draftOf(now.id)).toBe('a newer one\nhalf a message')
  expect(work.pinsOf(now.id)).toEqual(['repo::/new', 'repo::/app'])
  expect(JSON.parse(phone.storage.get(HOME_BOT_PINS_KEY)!).keys).toEqual([
    `${now.id}\nlocal\nbot-1`
  ])
  expect(JSON.parse(phone.shares.files.get('index')!)).toMatchObject([{ hostId: now.id }])
  // The entry it left in the account's list isn't offered as another computer.
  const { computersToConnect } = await import('./computers-to-connect')
  const offered = computersToConnect(
    [STUDIO, { ...OFFICE, online: false }],
    await app.loadHostCatalog()
  )
  expect(offered).toEqual([])
})

it('keeps both entries until every pin and draft has moved, and goes on after a restart', async () => {
  const app = await phoneWith(OLD_KEY, NEW_KEY)
  const [old, now] = [(await app.byKey(OLD_KEY))!, (await app.byKey(NEW_KEY))!]
  const work = await leaveWorkOn(old.id)
  const { HOME_BOT_PINS_KEY } = await import('../../home/bots/home-bot-pins')
  phone.storage.set(HOME_BOT_PINS_KEY, JSON.stringify({ keys: [`${old.id}\nlocal\nbot-1`] }))
  phone.refusesWrite = (key) => key === HOME_BOT_PINS_KEY
  expect(await app.tap(true)).toEqual({ status: 'opened', hostId: now.id })
  expect(await app.keys()).toEqual([NEW_KEY, OLD_KEY].sort())
  expect([work.draftOf(old.id), work.pinsOf(old.id)]).toEqual(['half a message', ['repo::/app']])

  phone.refusesWrite = () => false
  app.start()
  await vi.waitFor(async () => expect(await app.keys()).toEqual([NEW_KEY]))
  expect([work.draftOf(now.id), work.pinsOf(now.id)]).toEqual(['half a message', ['repo::/app']])
  expect(JSON.parse(phone.storage.get(HOME_BOT_PINS_KEY)!).keys).toEqual([
    `${now.id}\nlocal\nbot-1`
  ])
})

it('asks about a computer opened anew only once it is in, and never again after a no', async () => {
  const app = await phoneWith(OLD_KEY)
  computer.isAway = true
  expect(await app.tap(true)).toEqual({ status: 'failed' })
  expect([app.asked, await app.keys()]).toEqual([[], [OLD_KEY]])
  computer.isAway = false
  await app.tap(false)
  await app.tap(true)
  expect(app.asked).toHaveLength(1)
  expect(await app.keys()).toEqual([NEW_KEY, OLD_KEY].sort())
  const isNew = (id: string) => id !== oldId
  const oldId = (await app.byKey(OLD_KEY))!.id
  expect(await app.phoneComputers.sameQuestion(isNew, () => true)).toBeNull()
})

it('never merges by itself, nor takes a copied machine that ran beside this one', async () => {
  const MARK = 'a'.repeat(64)
  const app = await phoneWith(OLD_KEY, NEW_KEY)
  const oldId = (await app.byKey(OLD_KEY))!.id
  const question = () =>
    app.phoneComputers.sameQuestion(
      (id) => id !== oldId,
      (id) => id === oldId
    )
  const list = async (...computers: ListedComputer[]) => {
    cloud.list = computers
    await app.phoneComputers.refresh()
    await vi.advanceTimersByTimeAsync(0)
  }
  const [now, was] = [
    { ...STUDIO, installMark: MARK },
    { ...OFFICE, installMark: MARK }
  ]
  // One seen running after the other was may be a wiped computer, so its person is asked.
  await list({ ...was, online: false }, now)
  expect(await question()).toMatchObject({ earlier: { hostId: oldId } })
  expect(await app.keys()).toEqual([NEW_KEY, OLD_KEY].sort())
  // Both running once settles it for good.
  await list(was, now)
  await list(now)
  expect(await question()).toBeNull()
})

it('goes on with sealed drafts of a merged entry, the newer one first', async () => {
  const { createDeviceStore } = await import('../../device-store/device-store')
  const { createFakeGenerationFileSystem } =
    await import('../../mobile-web-shell/generations/generation-file-system-fake')
  const store = createDeviceStore({
    fileSystem: createFakeGenerationFileSystem(),
    roots: { cache: 'file:///cache', draft: 'file:///draft' },
    keychain: { read: async () => 'ab'.repeat(32), write: async () => {} },
    loadPairedHostIds: async () => ['new', 'old-host'],
    formerHostIds: async (hostId) => (hostId === 'new' ? ['old-host'] : [])
  })
  const key = (hostId: string, id: string) => `draft:commit:w:${hostId}::${id}`
  const read = async (id: string) => {
    const result = await store.read('new', 'draft', [key('new', id)])
    return result.status === 'ok' ? result.values[0] : result.status
  }
  await store.write('old-host', 'draft', [
    { key: key('old-host', 'one'), value: 'b25l' },
    { key: key('old-host', 'both'), value: 'b2xk' }
  ])
  await store.write('new', 'draft', [{ key: key('new', 'both'), value: 'bmV3' }])
  expect([await read('one'), await read('both')]).toEqual(['b25l', 'bmV3'])
  await store.write('new', 'draft', [{ key: key('new', 'both'), value: null }])
  expect(await read('both')).toBe('b2xk')
  // Once cleared here, a moved one doesn't come back.
  await store.write('new', 'draft', [
    { key: key('new', 'one'), value: null },
    { key: key('new', 'both'), value: null }
  ])
  expect([await read('one'), await read('both')]).toEqual([null, null])
})
