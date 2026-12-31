import { readFileSync } from 'node:fs'
import { beforeEach, expect, it, vi } from 'vitest'
import {
  ComputersSchema,
  type ListedComputer
} from '../../../../src/shared/connector-computer-contract'
import { OFFICE, offerOf, STUDIO } from '../../test-support/phone-account-cloud-fixture'
import type { findLostDrafts } from '../../drafts/lost-drafts'
import { pairingRelay } from '../../test-support/pairing-relay-fixture'

// The real list, pairing and host store; the sign-in, the service and the socket are stand-ins.

const phone = vi.hoisted(() => ({
  keychain: new Map<string, string>(),
  storage: new Map<string, string>(),
  refusesWrite: (_key: string): boolean => false,
  /** The hosts whose sealed drafts were wiped, and that were told to send nothing more. */
  wiped: new Array<string>(),
  unregistered: new Array<string>(),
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
// What a removal does besides, none of which is kept in the storage above.
vi.mock('../../notifications/push-registration', () => ({
  unregisterPushForRemovedHost: async (id: string) => {
    phone.unregistered.push(id)
    return () => {}
  }
}))
vi.mock('../../transport/connection/host-path-memory', () => ({ forgetHostPath: async () => {} }))
vi.mock('../../bots/avatars/bot-avatar-uploads', () => ({ forgetBotAvatarClients: () => {} }))
vi.mock('../../mobile-web-shell/generations/removed-host-shell-cache', () => ({
  deleteHostPageCache: async () => {},
  forgetHostUpdateFailures: async () => {}
}))
vi.mock('../../device-store/device-store', async (original) => ({
  ...(await original<object>()),
  processDeviceStore: () => ({ wipeHost: async () => {} }),
  wipeHostStore: async (id: string) => void phone.wiped.push(id)
}))
vi.mock('../phone-account', () => ({
  phoneAccount: {
    load: async () => {},
    signInKey: () => cloud.signIn,
    heldSession: () => null,
    computerKeys: async () => ({ keys: [], olderComputers: false, check: 'off' }),
    subscribe: () => () => {}
  }
}))
vi.mock('./computers-service', async (original) => ({
  ...(await original<object>()),
  listComputers: async () =>
    cloud.isAway
      ? null
      : { serverNow: Date.now(), computers: cloud.list, unreadableKeys: [], complete: true },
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
  const { loadHostCatalog } = await import('../../host-catalog/host-store')
  const { mutateStoredHosts } = await import('../../host-catalog/host-list-mutation-queue')
  const { removeHostAndCloseClient } = await import('../../host-catalog/host-removal-lifecycle')
  const { QueryClient } = await import('@tanstack/react-query')
  const queryClient = new QueryClient()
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
      (id) => removeHostAndCloseClient(id, () => {}, queryClient),
      async () => {},
      (id) => removeHostAndCloseClient(id, () => {}, queryClient, { keepDrafts: true })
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
  return (await findLostDrafts(await sealedStore(), host)).drafts.map(({ text }) => text)
}
async function sealedStore() {
  const { createDeviceStore } = await import('../../device-store/device-store')
  const { createFakeGenerationFileSystem } =
    await import('../../mobile-web-shell/generations/generation-file-system-fake')
  return createDeviceStore({
    fileSystem: createFakeGenerationFileSystem(),
    roots: { cache: 'file:///cache', draft: 'file:///draft' },
    keychain: { read: async () => 'ab'.repeat(32), write: async () => {} },
    loadPairedHostIds: async () => []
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
  phone.wiped.length = 0
  phone.unregistered.length = 0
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

/** Two entries by how each came to the phone: by code, or with a sign-in. */
async function pairFrom(old: string | undefined, kept: string | undefined) {
  const app = await phoneWith(OLD_KEY, NEW_KEY)
  await app.mutateStoredHosts((hosts) =>
    hosts.map((host) => ({ ...host, openedBy: host.publicKeyB64 === OLD_KEY ? old : kept }))
  )
  const oldId = (await app.byKey(OLD_KEY))?.id
  return { app, oldId, newId: (await app.byKey(NEW_KEY))?.id }
}

it.each([
  ['both by code', undefined, undefined, true, false],
  ['both with this sign-in', 'sign-in', 'sign-in', true, false],
  ['the old one by code', undefined, 'sign-in', true, true],
  ['the new one by code', 'sign-in', undefined, false, false],
  ['the old one with another sign-in', 'earlier', 'sign-in', false, false],
  ['the new one with another sign-in', 'sign-in', 'earlier', false, false]
])(
  'asks about two that came %s: only what stays as private',
  async (_name, old, kept, asks, joins) => {
    const { joinsSignIn } = await import('../../host-catalog/same-host')
    const { app } = await pairFrom(old, kept)
    const asked = await app.question()
    expect(asked !== null).toBe(asks)
    expect(asked !== null && joinsSignIn(asked)).toBe(joins)
    if (asked) {
      expect(await app.phoneComputers.merge(asked, app.seen)).toBe(true)
      expect((await app.byKey(NEW_KEY))?.openedBy).toBe(kept)
    }
  }
)

it.each([undefined, 'sign-in'])(
  'merges nothing once the sign-in changed, kept by %s',
  async (kept) => {
    for (const next of [null, 'other']) {
      for (const moment of ['before the yes', 'as it is written']) {
        resetPhone()
        const { app, oldId } = await pairFrom(undefined, kept)
        const work = await leaveWorkOn(oldId!)
        const asked = (await app.question())!
        const change = () => void (cloud.signIn = next)
        if (moment === 'before the yes') {
          change()
        } else {
          phone.onListed = change
        }
        expect(await app.phoneComputers.merge(asked, app.seen)).toBe(false)
        expect(cloud.signIn).toBe(next)
        expect((await app.byKey(OLD_KEY))?.id).toBe(oldId)
        expect(work.draftOf(oldId!)).toBe('half a message')
      }
    }
  }
)

it('asks nothing by a list that was read for the sign-in before', async () => {
  const { app } = await pairFrom(undefined, undefined)
  expect(await app.question()).not.toBeNull()
  cloud.signIn = 'other'
  expect(await app.phoneComputers.sameQuestion(app.seen)).toBeNull()
})

it('moves nothing on once the sign-in is over right as the merge is saved', async () => {
  const { app, oldId } = await pairFrom(undefined, 'sign-in')
  const work = await leaveWorkOn(oldId!)
  const asked = (await app.question())!
  phone.onChange = (key) => {
    if (key.endsWith('hosts')) {
      cloud.signIn = 'other'
    }
  }
  expect(await app.phoneComputers.merge(asked, app.seen)).toBe(true)
  expect(work.shareHosts()).toEqual([oldId, oldId])
  expect(work.botPins()).toEqual([`${oldId}\nlocal\nbot-1`])
})

it('merges nothing once either came to the phone another way', async () => {
  for (const [key, openedBy] of [
    [NEW_KEY, 'sign-in'],
    [OLD_KEY, 'sign-in']
  ]) {
    resetPhone()
    const { app } = await pairFrom(undefined, undefined)
    const asked = (await app.question())!
    await app.mutateStoredHosts((hosts) =>
      hosts.map((host) => (host.publicKeyB64 === key ? { ...host, openedBy } : host))
    )
    expect(await app.phoneComputers.merge(asked, app.seen)).toBe(false)
    expect(await app.keys()).toHaveLength(2)
  }
})

it('goes on belonging to the sign-in when a third entry turns up', async () => {
  const { app, newId } = await pairFrom(undefined, 'sign-in')
  expect(await app.phoneComputers.merge((await app.question())!, app.seen)).toBe(true)
  const THIRD = Buffer.alloc(32, 8).toString('base64')
  await app.mutateStoredHosts((hosts) => [
    ...hosts,
    {
      ...hosts[0]!,
      id: 'third',
      publicKeyB64: THIRD,
      openedBy: undefined,
      mergedFrom: undefined,
      merging: undefined
    }
  ])
  app.home.connected = (id) => id === 'third'
  app.home.away = (id) => id === newId
  const wiped = answered('wiped')
  const list = wiped.map((row, at) => ({ ...row, publicKey: at === 0 ? THIRD : NEW_KEY }))
  expect(await app.question(list)).toBeNull()
  // The other way round it joins what goes with the sign-in.
  app.home.connected = (id) => id === newId
  app.home.away = (id) => id === 'third'
  const back = wiped.map((row, at) => ({ ...row, publicKey: at === 0 ? NEW_KEY : THIRD }))
  expect(await app.phoneComputers.merge((await app.question(back))!, app.seen)).toBe(true)
  expect((await app.byKey(NEW_KEY))?.openedBy).toBe('sign-in')
})

it.each([undefined, 'sign-in'])(
  'leaves nothing for another account, wherever the merge was cut off, old by %s',
  async (old) => {
    let merges = 0
    for (let at = 0, isReached = true; isReached; at += 1) {
      resetPhone()
      const { app, oldId, newId } = await pairFrom(old, 'sign-in')
      const work = await leaveWorkOn(oldId!)
      const asked = (await app.question())!
      let step = -1
      phone.onChange = () => {
        step += 1
        if (step >= at) {
          throw new Error('power loss')
        }
      }
      const isMerged = await app.phoneComputers.merge(asked, app.seen).catch(() => false)
      phone.onChange = () => {}
      isReached = step >= at
      if (!isMerged) {
        continue
      }
      merges += 1
      vi.resetModules()
      cloud.signIn = 'other'
      const other = await phoneWith()
      expect(await other.loadHostCatalog()).toEqual([])
      const { refreshInbox } = await import('../../incoming-share/inbox')
      expect((await refreshInbox()).targets).toEqual([])
      await vi.waitFor(() => expect(phone.wiped).toContain(newId))
      await other.phoneComputers.resumeMerges(other.seen)
      await vi.waitFor(async () => {
        const left = JSON.stringify(work.all())
        expect([at, left.includes('half a message'), left.includes('report')]).toEqual([
          at,
          false,
          false
        ])
        expect(phone.wiped).toContain(oldId)
        expect(phone.unregistered).toContain(oldId)
      })
      // Pins stay by their entry, which no account can have again.
      expect(work.shareHosts).toThrow()
    }
    expect(merges).toBeGreaterThan(5)
  }
)
