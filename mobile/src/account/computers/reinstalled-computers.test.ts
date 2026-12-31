import { readFileSync } from 'node:fs'
import { beforeEach, expect, it, vi } from 'vitest'
import {
  ComputersSchema,
  type ListedComputer
} from '../../../../src/shared/connector-computer-contract'
import { OFFICE, offerOf, STUDIO } from '../../test-support/account-cloud-fixture'
import type { findLostDrafts } from '../../drafts/lost-drafts'
import type { GenerationFileSystem } from '../../mobile-web-shell/generations/generation-store-file-system'
import { pairingRelay } from '../../test-support/rpc-recording/fixtures/relay-pairing-fixtures'

// The real list, pairing and host store; the sign-in, the service and the socket are stand-ins.

const phone = vi.hoisted(() => ({
  keychain: new Map<string, string>(),
  storage: new Map<string, string>(),
  refusesWrite: (_key: string): boolean => false,
  /** Each change to what is stored, before it is made. */
  onChange: (_key: string): void => {},
  onListed: (): void => {},
  shares: {
    files: new Map<string, string>(),
    list: async () => [...phone.shares.files.keys()].filter((id) => id !== 'index'),
    read: async (id: string) => phone.shares.files.get(id) ?? null,
    write: async (id: string, value: string) => {
      changing(id)
      phone.shares.files.set(id, value)
    }
  }
}))
function changing(key: string) {
  phone.onChange(key)
  if (phone.refusesWrite(key)) {
    throw new Error('storage is full')
  }
}
/** Lists the service itself answered; its own test keeps them true. */
const recorded = (name: string): Record<string, unknown> =>
  JSON.parse(
    readFileSync(
      new URL(`../../../../cloud/apps/connector/test/${name}.json`, import.meta.url),
      'utf8'
    )
  )
const SERVICE = { ...recorded('copied-computers'), ...recorded('guessed-computers') }
const answered = (name: 'wiped' | 'bothOn' | 'copyOff' | 'justWiped' | 'later') =>
  ComputersSchema.parse(SERVICE[name]).computers
const cloud: { list: ListedComputer[]; isAway: boolean; signIn: string | null } = {
  list: [],
  isAway: false,
  signIn: 'sign-in'
}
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
      changing(key)
      phone.storage.set(key, value)
    },
    removeItem: async (key: string) => {
      changing(key)
      phone.storage.delete(key)
    },
    multiGet: async (keys: string[]) => keys.map((key) => [key, phone.storage.get(key) ?? null]),
    getAllKeys: async () => {
      phone.onListed()
      return [...phone.storage.keys()]
    },
    multiRemove: async (keys: string[]) => {
      keys.forEach(changing)
      keys.forEach((key) => phone.storage.delete(key))
    }
  }
}))
vi.mock('expo-document-picker', () => ({}))
vi.mock('expo-file-system', () => ({}))
vi.mock('expo-modules-core', () => ({
  requireOptionalNativeModule: () => phone.shares
}))
vi.mock('../../../modules/apimes-mobile-web-shell/src/index', () => ({
  savedFileStatus: async () => 'readable'
}))
vi.mock('../phone-account', () => ({
  phoneAccount: { load: async () => {}, signInKey: () => cloud.signIn, subscribe: () => () => {} }
}))
vi.mock('./computers-service', async (original) => ({
  ...(await original<object>()),
  listComputers: async () => (cloud.isAway ? null : cloud.list),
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
  const { forgetHostPageStorage } =
    await import('../../mobile-web-shell/page-storage/removed-host-page-storage')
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
      async (id) => {
        await removeHost(id)
        await forgetHostPageStorage(id, { keepDrafts: true })
      }
    )
  start()
  const byKey = async (publicKey: string) =>
    (await loadHostCatalog()).find((host) => host.publicKeyB64 === publicKey)
  const keys = async () => (await loadHostCatalog()).map((host) => host.publicKeyB64).sort()
  const oldId = (await byKey(OLD_KEY))?.id
  /** What Home sees: the old one away and every other one connected, until a test says otherwise. */
  const home = { connected: (id: string) => id !== oldId, away: (id: string) => id === oldId }
  const seen = {
    isConnected: (id: string) => home.connected(id),
    isAway: (id: string) => home.away(id),
    workspacesOf: (id: string) => (id === oldId ? [{ id: 'repo::/app', name: 'Checkout' }] : [])
  }
  /** Reads the account's list, then asks what Home would. */
  const question = async (list = cloud.list) => {
    cloud.list = list
    await phoneComputers.refresh()
    return phoneComputers.sameQuestion(seen)
  }
  return {
    phoneComputers,
    start,
    keys,
    byKey,
    loadHostCatalog,
    mutateStoredHosts,
    home,
    seen,
    question
  }
}

const SHARE = '00000000-0000-4000-8000-000000000001'
/** The drafts Home lists for the hosts merged into another. */
async function listedDrafts(host: Parameters<typeof findLostDrafts>[1]) {
  const { findLostDrafts } = await import('../../drafts/lost-drafts')
  return (await findLostDrafts(await sealedStore(), host)).map(({ text }) => text)
}
async function sealedStore(
  fileSystem?: GenerationFileSystem,
  formerHostIds?: (hostId: string) => Promise<string[]>
) {
  const { createDeviceStore } = await import('../../device-store/device-store')
  const { createFakeGenerationFileSystem } =
    await import('../../mobile-web-shell/generations/generation-file-system-fake')
  return createDeviceStore({
    fileSystem: fileSystem ?? createFakeGenerationFileSystem(),
    roots: { cache: 'file:///cache', draft: 'file:///draft' },
    keychain: { read: async () => 'ab'.repeat(32), write: async () => {} },
    loadPairedHostIds: async () => ['new', 'old-host'],
    formerHostIds
  })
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
  const { HOME_BOT_PINS_KEY } = await import('../../home/bots/home-bot-pins')
  phone.storage.set(HOME_BOT_PINS_KEY, JSON.stringify({ keys: [`${hostId}\nlocal\nbot-1`] }))
  const chat = { hostId, computer: 'Mac', worktreeId: 'w', sessionId: 's', title: '', used: 1 }
  phone.shares.files.set('index', JSON.stringify([chat]))
  phone.shares.files.set(SHARE, JSON.stringify({ id: SHARE, created: 1, items: [], target: chat }))
  const { rememberDownload, savedDownload } =
    await import('../../platform/downloads/download-results')
  await rememberDownload(
    { hostId, key: 'report' },
    { uri: 'file:///report', name: 'report.txt', mime: 'text/plain' }
  )
  return {
    /** Everything the phone keeps but its list of hosts. */
    all: () => ({
      storage: [...phone.storage].filter(([key]) => key !== appKey('hosts')).sort(),
      shares: [...phone.shares.files].sort()
    }),
    botPins: () => read(HOME_BOT_PINS_KEY).keys,
    shareHosts: () => [
      JSON.parse(phone.shares.files.get('index')!)[0].hostId,
      JSON.parse(phone.shares.files.get(SHARE)!).target.hostId
    ],
    download: async (id: string) => (await savedDownload(id, 'report', 'report.txt')).status,
    draft,
    pin: (id: string, ...worktrees: string[]) =>
      phone.storage.set(pins(id), JSON.stringify(worktrees)),
    draftOf: (id: string) => read(drafts(id))?.chatDrafts.tab.text,
    pinsOf: (id: string) => read(pins(id))
  }
}

function resetPhone() {
  vi.resetModules()
  phone.keychain.clear()
  phone.storage.clear()
  phone.refusesWrite = () => false
  phone.onChange = () => {}
  phone.onListed = () => {}
  phone.shares.files.clear()
  computer.isAway = false
  computer.installs.clear()
  Object.assign(cloud, { list: answered('wiped'), isAway: false, signIn: 'sign-in' })
}

beforeEach(() => {
  vi.stubGlobal('__DEV__', true)
  resetPhone()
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

  const asked = await app.question()
  expect(asked).toMatchObject({ kept: { name: 'Studio Mac' }, old: { name: 'My studio' } })
  expect(await app.keys()).toEqual([NEW_KEY, OLD_KEY].sort())
  expect(await app.phoneComputers.merge(asked!, app.seen)).toBe(true)
  expect(await app.loadHostCatalog()).toMatchObject([
    {
      id: now.id,
      publicKeyB64: NEW_KEY,
      name: 'My studio',
      credentialStatus: 'ready',
      formerWorkspaces: [{ id: 'repo::/app', name: 'Checkout' }]
    }
  ])
  expect(work.draftOf(now.id)).toBe('a newer one')
  expect(await listedDrafts((await app.byKey(NEW_KEY))!)).toEqual(['half a message'])
  expect(work.pinsOf(now.id)).toEqual(['repo::/new'])
  expect(work.botPins()).toEqual([`${now.id}\nlocal\nbot-1`])
  expect(work.shareHosts()).toEqual([now.id, now.id])
  expect(await work.download(now.id)).toBe('readable')
  // The entry it left in the account's list isn't offered as another computer.
  const { computersToConnect } = await import('./computers-to-connect')
  expect(computersToConnect(answered('wiped'), await app.loadHostCatalog())).toEqual([])
})

it('changes nothing when the merge itself can not be saved', async () => {
  const app = await phoneWith(OLD_KEY, NEW_KEY)
  const work = await leaveWorkOn((await app.byKey(OLD_KEY))!.id)
  const asked = await app.question()
  const before = work.all()
  phone.refusesWrite = (key) => key.endsWith('hosts')
  await expect(app.phoneComputers.merge(asked!, app.seen)).rejects.toThrow('storage is full')
  phone.refusesWrite = () => false
  await app.phoneComputers.resumeMerges(app.seen)
  expect(await app.keys()).toEqual([NEW_KEY, OLD_KEY].sort())
  expect(work.all()).toEqual(before)
})

it('goes on after a restart with what a merge could not move, and brings nothing back', async () => {
  const app = await phoneWith(OLD_KEY, NEW_KEY)
  const [old, now] = [(await app.byKey(OLD_KEY))!, (await app.byKey(NEW_KEY))!]
  const work = await leaveWorkOn(old.id)
  const { HOME_BOT_PINS_KEY } = await import('../../home/bots/home-bot-pins')
  phone.refusesWrite = (key) => [HOME_BOT_PINS_KEY, 'index'].includes(key)
  expect(await app.phoneComputers.merge((await app.question())!, app.seen)).toBe(true)
  expect(await app.keys()).toEqual([NEW_KEY])
  expect(work.botPins()).toEqual([`${old.id}\nlocal\nbot-1`])
  expect(work.shareHosts()).toEqual([old.id, old.id])
  phone.refusesWrite = () => false
  // The share sheet clears what belongs to no host.
  const { refreshInbox } = await import('../../incoming-share/inbox')
  await refreshInbox()
  await app.phoneComputers.resumeMerges(app.seen)
  expect(work.botPins()).toEqual([`${now.id}\nlocal\nbot-1`])
  expect(work.shareHosts()).toEqual([now.id, now.id])
  expect((await app.byKey(NEW_KEY))?.merging).toBeUndefined()
})

it('never asks about a copy of a machine, whatever the phone saw of it first', async () => {
  // The service told them apart before this phone was ever online.
  const late = await phoneWith(OLD_KEY, NEW_KEY)
  expect(await late.question(answered('copyOff'))).toBeNull()
  cloud.signIn = null
  late.start()
  expect(await late.phoneComputers.sameQuestion(late.seen)).toBeNull()
  cloud.signIn = 'sign-in'
  // Without the service's word for it too, the phone keeps that both were connected at once.
  const unsaid = (list: ListedComputer[]) => list.map((row) => ({ ...row, copied: undefined }))
  vi.resetModules()
  phone.keychain.clear()
  phone.storage.clear()
  const early = await phoneWith(OLD_KEY, NEW_KEY)
  expect(await early.question(unsaid(answered('bothOn')))).toBeNull()
  expect(await early.question(unsaid(answered('copyOff')))).toBeNull()
  expect(await early.question(answered('wiped'))).toBeNull()
})

it('waits while the service only guesses that both run, and asks once it no longer does', async () => {
  const app = await phoneWith(OLD_KEY, NEW_KEY)
  // It never says who is connected, so a name alone may as well be a copy's.
  const unmarked = answered('later').map((row) => ({ ...row, installMark: undefined }))
  expect(await app.question(unmarked)).toBeNull()
  expect(await app.question(answered('justWiped'))).toBeNull()
  const asked = await app.question(answered('later'))
  expect(asked).not.toBeNull()
  expect(await app.phoneComputers.merge(asked!, app.seen)).toBe(true)
  expect(await app.keys()).toEqual([NEW_KEY])
})

it('keeps two apart for good once both were connected to this phone', async () => {
  const app = await phoneWith(OLD_KEY, NEW_KEY)
  cloud.signIn = null
  app.start()
  const { connected } = app.home
  app.home.connected = () => true
  expect(await app.phoneComputers.sameQuestion(app.seen)).toBeNull()
  app.home.connected = connected
  expect(await app.phoneComputers.sameQuestion(app.seen)).toBeNull()
})

it('asks nothing until the account says what it knows, nor again after a no', async () => {
  const app = await phoneWith(OLD_KEY, NEW_KEY)
  expect(await app.phoneComputers.sameQuestion(app.seen)).toBeNull()
  cloud.isAway = true
  expect(await app.question()).toBeNull()
  cloud.isAway = false
  const { connected } = app.home
  // Opened is not yet connected.
  app.home.connected = () => false
  expect(await app.question()).toBeNull()
  app.home.connected = connected
  const asked = await app.question()
  expect(asked).not.toBeNull()
  await app.phoneComputers.keepApart(asked!)
  expect(await app.question()).toBeNull()
})

const withMarks = (...marks: string[]) =>
  answered('wiped').map((row, at) => ({ ...row, installMark: marks[at]?.repeat(64) }))

const CHANGES: [string, (app: Awaited<ReturnType<typeof phoneWith>>) => unknown][] = [
  ['the old one connected', (app) => (app.home.connected = () => true)],
  ['the new one left', (app) => (app.home.connected = () => false)],
  ['the service now knows two copies', () => (cloud.list = answered('copyOff'))],
  ['both are online', () => (cloud.list = answered('bothOn'))],
  ['the service now tells two installs', () => (cloud.list = withMarks('b', 'c'))],
  [
    'another one alike turned up',
    (app) =>
      app.mutateStoredHosts((hosts) => [
        ...hosts,
        {
          ...hosts.find(({ publicKeyB64 }) => publicKeyB64 === OLD_KEY)!,
          id: 'third',
          publicKeyB64: Buffer.alloc(32, 8).toString('base64')
        }
      ])
  ],
  ['the account can no longer be asked', () => (cloud.isAway = true)],
  [
    'the old entry has another key',
    (app) =>
      app.mutateStoredHosts((hosts) =>
        hosts.map((host) =>
          host.publicKeyB64 === OLD_KEY
            ? { ...host, publicKeyB64: Buffer.alloc(32, 9).toString('base64') }
            : host
        )
      )
  ]
]

it.each(CHANGES)('merges nothing on a yes when %s meanwhile', async (_name, change) => {
  const app = await phoneWith(OLD_KEY, NEW_KEY)
  const work = await leaveWorkOn((await app.byKey(OLD_KEY))!.id)
  // The two had no mark yet, only one name.
  const asked = (await app.question(withMarks()))!
  await change(app)
  const [count, before] = [(await app.keys()).length, work.all()]
  expect(await app.phoneComputers.merge(asked, app.seen)).toBe(false)
  expect(await app.keys()).toHaveLength(count)
  expect((await app.byKey(NEW_KEY))?.merging).toBeUndefined()
  expect(work.all()).toEqual(before)
})

it.each(CHANGES)('takes neither off by itself when %s meanwhile', async (_name, change) => {
  const app = await phoneWith(OLD_KEY, NEW_KEY)
  const work = await leaveWorkOn((await app.byKey(OLD_KEY))!.id)
  const asked = (await app.question())!
  // As a merge broken off before it was saved left it, with nothing read anew since.
  const merging = { hostId: asked.old.hostId, publicKey: NEW_KEY, oldKey: OLD_KEY }
  await app.mutateStoredHosts((hosts) =>
    hosts.map((host) => (host.id === asked.kept.hostId ? { ...host, merging } : host))
  )
  await change(app)
  const [count, before] = [(await app.keys()).length, work.all()]
  await app.phoneComputers.resumeMerges(app.seen)
  expect(await app.keys()).toHaveLength(count)
  expect((await app.byKey(NEW_KEY))?.merging).toBeUndefined()
  expect(work.all()).toEqual(before)
})

it('leaves all of both as it was when the old one comes back during a merge', async () => {
  const app = await phoneWith(OLD_KEY, NEW_KEY)
  const work = await leaveWorkOn((await app.byKey(OLD_KEY))!.id)
  const asked = (await app.question())!
  const before = work.all()
  phone.onListed = () => (app.home.connected = () => true)
  expect(await app.phoneComputers.merge(asked, app.seen)).toBe(false)
  expect(app.home.connected('any')).toBe(true)
  expect(await app.keys()).toEqual([NEW_KEY, OLD_KEY].sort())
  expect((await app.byKey(NEW_KEY))?.merging).toBeUndefined()
  expect(work.all()).toEqual(before)
})

const PLACE = { old: 'draft:fileEdit:w:old-host::a.ts', new: 'draft:fileEdit:w:new::a.ts' }
/** Whether a disk that fails from its nth change on got that far. */
function failingFrom(at: number, disk: GenerationFileSystem) {
  let left = at
  const step = () => {
    left -= 1
    if (left < 0) {
      throw new Error('power loss')
    }
  }
  const { writeBytes, moveFile, delete: remove } = disk
  Object.assign(disk, {
    writeBytes: async (...args: Parameters<typeof writeBytes>) => (step(), writeBytes(...args)),
    moveFile: async (...args: Parameters<typeof moveFile>) => (step(), moveFile(...args)),
    delete: async (...args: Parameters<typeof remove>) => (step(), remove(...args))
  })
  return {
    isReached: () => left < 0,
    mend: () => Object.assign(disk, { writeBytes, moveFile, delete: remove })
  }
}

it('brings a sealed draft over once, wherever that is cut off', async () => {
  const { createFakeGenerationFileSystem } =
    await import('../../mobile-web-shell/generations/generation-file-system-fake')
  const former = async (hostId: string) => (hostId === 'new' ? ['old-host'] : [])
  let steps = 0
  for (let isReached = true; isReached; steps += 1) {
    const disk = createFakeGenerationFileSystem()
    const store = await sealedStore(disk, former)
    await store.write('old-host', 'draft', [{ key: PLACE.old, value: 'b2xk' }])
    const power = failingFrom(steps, disk)
    await store.read('new', 'draft', [PLACE.new])
    isReached = power.isReached()
    power.mend()
    const again = await sealedStore(disk, former)
    const read = async () => {
      const result = await again.read('new', 'draft', [PLACE.new])
      return result.status === 'ok' ? result.values[0] : result.status
    }
    expect([steps, await read()]).toEqual([steps, 'b2xk'])
    for (const value of ['bmV3', null]) {
      expect(await again.write('new', 'draft', [{ key: PLACE.new, value }])).toEqual({
        written: true
      })
      expect([steps, await read()]).toEqual([steps, value])
    }
  }
  expect(steps).toBeGreaterThan(4)
})

it('leaves both sealed drafts of one place as they are', async () => {
  const store = await sealedStore(undefined, async (id) => (id === 'new' ? ['old-host'] : []))
  const read = async (hostId: string, key: string) => {
    const result = await store.read(hostId, 'draft', [key])
    return result.status === 'ok' ? result.values[0] : result.status
  }
  // Home lists a chat's, so it never moves; nothing lists a file's, which comes once its place is empty.
  for (const [value, chat, file] of [
    ['bmV3', 'bmV3', 'bmV3'],
    [null, null, 'b2xk']
  ]) {
    await store.write('old-host', 'draft', [
      { key: 'draft:chat:w:', value: 'b2xk' },
      { key: PLACE.old, value: 'b2xk' }
    ])
    await store.write('new', 'draft', [
      { key: 'draft:chat:w:', value: value! },
      { key: PLACE.new, value: value! }
    ])
    expect(await read('new', 'draft:chat:w:')).toBe(chat)
    expect(await read('old-host', 'draft:chat:w:')).toBe('b2xk')
    expect(await read('new', PLACE.new)).toBe(file)
  }
})

it.each(['fails', 'is the last one before a restart', 'meets an edit'])(
  'loses, repeats and overwrites nothing when any step of a merge %s',
  async (trouble) => {
    let merges = 0
    for (let at = 0, isReached = true; isReached; at += 1) {
      resetPhone()
      const app = await phoneWith(OLD_KEY, NEW_KEY)
      const [old, now] = [(await app.byKey(OLD_KEY))!, (await app.byKey(NEW_KEY))!]
      const work = await leaveWorkOn(old.id)
      work.draft(now.id, 'typed here')
      work.pin(now.id, 'repo::/new')
      const asked = (await app.question())!
      const edit = () => {
        work.draft(now.id, 'only this')
        work.pin(now.id, 'repo::/last')
      }
      let step = -1
      phone.onChange = (key) => {
        step += 1
        if (trouble === 'meets an edit') {
          return step === at ? edit() : undefined
        }
        if (step === at || (step > at && trouble !== 'fails')) {
          throw new Error(`stopped at ${key}`)
        }
      }
      const isMerged = await app.phoneComputers.merge(asked, app.seen).catch(() => false)
      phone.onChange = () => {}
      isReached = step >= at
      if (!isReached || trouble !== 'meets an edit') {
        edit()
      }
      const kept = () => ({ draft: work.draftOf(now.id), pins: work.pinsOf(now.id) })
      const unchanged = { draft: 'only this', pins: ['repo::/last'] }
      if (!isMerged) {
        expect(await app.keys()).toEqual([NEW_KEY, OLD_KEY].sort())
        expect({ ...kept(), old: work.draftOf(old.id) }).toEqual({
          ...unchanged,
          old: 'half a message'
        })
        continue
      }
      merges += 1
      const listed = async (phoneNow: typeof app) => listedDrafts((await phoneNow.byKey(NEW_KEY))!)
      const atOnce = { ...kept(), listed: await listed(app) }
      // Taken off by hand as soon as it is there.
      const pin = `${now.id}\nlocal\nbot-1`
      const isUnpinned = work.botPins().includes(pin)
      if (isUnpinned) {
        const { HOME_BOT_PINS_KEY } = await import('../../home/bots/home-bot-pins')
        phone.storage.set(HOME_BOT_PINS_KEY, JSON.stringify({ keys: [] }))
      }
      const later: object[] = []
      for (let restarts = 0; restarts < 2; restarts += 1) {
        vi.resetModules()
        const again = await phoneWith()
        await again.phoneComputers.resumeMerges(again.seen)
        later.push({
          ...kept(),
          listed: await listed(again),
          merging: (await again.byKey(NEW_KEY))!.merging,
          botPins: work.botPins(),
          shares: work.shareHosts(),
          download: await work.download(now.id)
        })
      }
      const all = { ...unchanged, listed: ['half a message'] }
      const moved = {
        ...all,
        merging: undefined,
        botPins: isUnpinned ? [] : [pin],
        shares: [now.id, now.id],
        download: 'readable'
      }
      expect({ at, atOnce, later }).toEqual({ at, atOnce: all, later: [moved, moved] })
    }
    expect(merges).toBeGreaterThan(5)
  }
)
