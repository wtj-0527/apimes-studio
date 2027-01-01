import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { MOBILE_RELAY_CLOSE_CODE } from '../../../../src/shared/remote-runtime/relay/mobile-relay-close-codes'
import type { connectMobileRelayForPairing } from '../../pairing/mobile-relay-physical-client'
import type { ConnectionState } from '../../transport/connection/connection-state'
import type { RelayHostReachability } from '../../transport/relay/relay-host-reachability'
import {
  answer,
  BOTH,
  cloud,
  codeFor,
  listOf,
  OFFICE,
  STUDIO
} from '../../test-support/phone-account-cloud-fixture'
import {
  answerPhone,
  type Asked,
  computer,
  type ComputerRemoval,
  resetComputer,
  scan,
  startPhoneApp
} from '../../test-support/phone-computers-app-fixture'

// The phone's real sign-in, computer list, pairing and host store against a small Orca Cloud with two
// computers. Only the socket to a computer is a stand-in.

const device = vi.hoisted(() => ({
  keychain: new Map<string, string>(),
  storage: new Map<string, string>(),
  beforeKeychain: async (_key: string): Promise<void> => {},
  onAppState: new Array<(state: string) => void>()
}))

vi.mock('react-native', () => ({
  Platform: { OS: 'ios', constants: {} },
  AppState: {
    currentState: 'active',
    addEventListener: (_event: string, listener: (state: string) => void) => {
      device.onAppState.push(listener)
      return { remove: () => {} }
    }
  }
}))
vi.mock('expo-constants', () => ({ default: { deviceName: 'Alex’s phone' } }))
const browser = vi.hoisted(() => ({ leaves: false }))
vi.mock('expo-web-browser', () => ({
  openAuthSessionAsync: async (pageUrl: string) =>
    browser.leaves
      ? { type: 'cancel' }
      : {
          type: 'success',
          url: `apimes-studio://auth?code=code&state=${new URL(pageUrl).searchParams.get('state')}`
        }
}))
vi.mock('expo-secure-store', async () =>
  (await import('../../test-support/phone-storage-fixture')).secureStoreOn(device)
)
vi.mock('@react-native-async-storage/async-storage', async () => ({
  default: (await import('../../test-support/phone-storage-fixture')).asyncStorageOn(device)
}))
vi.mock('expo-crypto', () => ({
  getRandomBytes: (length: number) => crypto.getRandomValues(new Uint8Array(length)),
  getRandomValues: (array: Uint8Array<ArrayBuffer>) => crypto.getRandomValues(array)
}))
vi.mock('../../transport/rpc/direct-rpc-connect', () => ({
  connect: (_endpoint: string, _token: string, publicKey: string) => ({
    sendRequest: (method: string, params: Asked) =>
      computer.nearby ? answerPhone(publicKey, method, params) : Promise.reject(new Error('away')),
    close: () => {}
  })
}))
vi.mock('../../pairing/mobile-relay-physical-client', () => ({
  connectMobileRelayForPairing: ({
    desktopPublicKeyB64
  }: Parameters<typeof connectMobileRelayForPairing>[0]) => {
    let closed = (_error: Error) => {}
    const gone = new Promise<never>((_resolve, reject) => (closed = reject))
    gone.catch(() => {})
    return {
      sendRequest: (method: string, params: Asked) =>
        Promise.race([gone, answerPhone(desktopPublicKeyB64, method, params)]),
      close: () => closed(new Error('closed'))
    }
  }
}))

const startApp = (removal?: ComputerRemoval) => startPhoneApp(device, removal)

async function signedInApp() {
  const app = await startApp()
  expect(await app.phoneAccount.signIn()).toBe('signed-in')
  return app
}

async function openBoth(app: Awaited<ReturnType<typeof startApp>>) {
  await app.open(STUDIO)
  cloud.answer = codeFor(OFFICE.publicKey)
  await app.open(OFFICE)
}

// The first load compiles every module; keep that out of the first test's time.
beforeAll(async () => {
  vi.stubGlobal('__DEV__', true)
  await import('./phone-computers')
}, 60_000)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.stubGlobal('__DEV__', true)
  vi.stubEnv('EXPO_PUBLIC_APIMES_ACCOUNT_SERVICE', 'https://login.example.com')
  vi.stubEnv('EXPO_PUBLIC_APIMES_COMPUTERS_SERVICE', 'https://computers.example.com')
  vi.stubGlobal('fetch', answer)
  device.keychain.clear()
  device.storage.clear()
  Object.assign(cloud, { signInEnded: false, issued: 0, asks: [] })
  cloud.list = listOf(STUDIO, OFFICE)
  cloud.answer = codeFor(STUDIO.publicKey)
  browser.leaves = false
  device.beforeKeychain = async () => {}
  resetComputer()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

it('opens a computer with this sign-in’s key and pass, and asks only once', async () => {
  const app = await signedInApp()
  const opened = await app.open(STUDIO)
  expect(opened).toMatchObject({ status: 'opened' })
  const token = await app.phoneAccount.freshToken()
  expect(cloud.asks).toMatchObject([
    { sealKey: token.status === 'ok' && token.phoneKey.publicKeyB64, phonePass: 'pass-1' }
  ])
  expect(await app.open(STUDIO)).toEqual(opened)
  // Not opened when the person has left, though it is there already.
  expect(await app.open(STUDIO, AbortSignal.abort())).toEqual({ status: 'cancelled' })
  expect(cloud.asks).toHaveLength(1)
})

it.each(['scan', 'sign-in'])('asks again at a tap, only once refused: %s', async (by) => {
  const app = await signedInApp()
  await (by === 'scan' ? scan(STUDIO.publicKey) : app.open(STUDIO))
  const [{ id: hostId }] = await (await import('../../host-catalog/host-store')).loadHostCatalog()
  const opener = await import('./open-listed-computer')
  const [refreshed, digits]: [string[], (string | null)[]] = [[], []]
  // Out of reach is no refusal; the sign-in's own is connected to first.
  let relay: RelayHostReachability = by === 'scan' ? 'unreachable' : 'connecting'
  const getState = (): ConnectionState => (relay === 'connecting' ? 'connected' : 'reconnecting')
  const [getRelayHostReachability, isPairingRejected] = [() => relay, () => false]
  const refreshHostClient = (id: string) => void refreshed.push(id)
  const told = { getState, getRelayHostReachability, isPairingRejected, refreshHostClient }
  const unused = { acquire: () => null, release: () => {}, subscribeHostState: () => () => {} }
  const onAsked = (shown: string | null) => void digits.push(shown)
  const [computers, { signal }] = [app.phoneComputers, new AbortController()]
  const context = { computers, connections: { ...told, ...unused }, signal, onAsked }
  const mac = { name: 'Mac', publicKeyB64: STUDIO.publicKey }
  const tap = () => opener.openRefusedComputer(mac, context)
  const [before, codes] = [cloud.asks.length, app.byCode()]
  expect(await opener.openListedComputer(STUDIO, context)).toEqual({ status: 'opened', hostId })
  relay = 'credential-refused'
  cloud.answer = () => ({ v: 1, state: 'refused', reason: 'confirm_declined' })
  expect(await tap()).toEqual({ status: 'declined' })
  expect([digits, app.byCode()]).toEqual([[expect.stringMatching(/^\d\d$/)], codes])
  cloud.answer = codeFor(STUDIO.publicKey)
  // Allowed, but the pairing breaks off: what was here stays as it was.
  computer.beforeAnswer = () => Promise.reject(new Error('away'))
  expect([await tap(), app.byCode()]).toEqual([{ status: 'failed' }, codes])
  computer.beforeAnswer = async () => {}
  expect([await tap(), refreshed]).toEqual([{ status: 'opened', hostId }, [hostId]])
  expect([app.stored(), app.byCode()]).toEqual([[STUDIO.publicKey], []])
  await app.phoneAccount.signOut()
  expect(await tap()).toEqual({ status: 'unlisted' })
  // The code that didn't work was replaced once.
  expect(cloud.asks).toHaveLength(before + 4)
})

it('replaces a code that did not work without another tap', async () => {
  const app = await signedInApp()
  const allowed: (boolean | undefined)[] = []
  const { RelayOuterError } =
    await import('../../../../src/shared/remote-runtime/relay/client/relay-e2ee-link')
  computer.beforeAnswer = async () => {
    if (cloud.asks.length === 1) {
      throw new RelayOuterError(MOBILE_RELAY_CLOSE_CODE.HOST_OFFLINE)
    }
  }
  const { signal } = new AbortController()
  await app.phoneComputers.open(STUDIO, signal, (digits, before) => {
    allowed.push(...(digits ? [before] : []))
  })
  expect(await app.hosts()).toEqual([STUDIO.publicKey])
  expect(allowed).toEqual([false, true])
  expect(cloud.asks).toHaveLength(2)
})

it('forgets a computer of the sign-in that refuses the phone, and asks it only at a tap', async () => {
  const app = await signedInApp()
  const opened = await app.open(STUDIO)
  const hostId = opened.status === 'opened' ? opened.hostId : ''
  const { forgetRefused } = app.phoneComputers
  const secrets = () => [...device.keychain.keys()].filter((key) => key.includes(hostId))
  const list = cloud.list
  cloud.list = () => new Response(null, { status: 502 })
  await forgetRefused(hostId, () => true)
  expect(await app.hosts()).toEqual([STUDIO.publicKey])
  // Said by the computer itself, it needs no list.
  await forgetRefused(hostId, () => true, true)
  expect([await app.hosts(), secrets(), cloud.asks.length]).toEqual([[], [], 1])
  cloud.list = list
  // The same host again, so the drafts kept under it are still its own.
  expect(await app.open(STUDIO)).toEqual({ status: 'opened', hostId })
  expect(cloud.asks).toHaveLength(2)
  await forgetRefused(hostId, () => true)
  expect(await app.hosts()).toEqual([])

  await scan(STUDIO.publicKey)
  await vi.waitFor(() => expect(app.stored()).toHaveLength(1))
  const { loadHostCatalog } = await import('../../host-catalog/host-store')
  await forgetRefused((await loadHostCatalog())[0].id, () => true)
  expect(app.byCode()).toEqual([STUDIO.publicKey])
})

it('lists each of the account’s computers once on Home, and asks none that was not tapped', async () => {
  const app = await signedInApp()
  const { computersToConnect } = await import('./computers-to-connect')
  const { homeFleetSummary } = await import('../../home/home-host-connection-projection')
  const store = await import('../../host-catalog/host-store')
  const home = async () => {
    await app.phoneComputers.refresh()
    const hosts = await store.loadHostCatalog()
    const toConnect = computersToConnect(app.phoneComputers.getState().list?.computers ?? [], hosts)
    const { online, count } = homeFleetSummary(
      hosts.map(() => 'connected' as const),
      toConnect
    )
    return { toConnect: toConnect.map((computer) => computer.name), online, count }
  }
  await scan(OFFICE.publicKey)
  expect(await home()).toEqual({ toConnect: ['Studio Mac'], online: 2, count: 2 })
  cloud.list = () =>
    Response.json({ v: 1, serverNow: 1, computers: [{ ...STUDIO, online: false }, OFFICE] })
  expect(await home()).toEqual({ toConnect: ['Studio Mac'], online: 1, count: 2 })
  expect(cloud.asks).toEqual([])

  expect(await app.open(STUDIO)).toMatchObject({ status: 'opened' })
  expect(await home()).toEqual({ toConnect: [], online: 2, count: 2 })
})

it('pairs again with a computer that refuses the phone, and keeps the entry it had', async () => {
  const app = await signedInApp()
  const opened = await app.open(STUDIO)
  const again = () => app.phoneComputers.open(STUDIO, new AbortController().signal, undefined, true)
  cloud.answer = () => ({ v: 1, state: 'refused', reason: 'company_rule' })
  expect(await again()).toEqual({ status: 'company-rule' })
  cloud.answer = codeFor(STUDIO.publicKey)
  const before = computer.pairings
  expect(await again()).toEqual(opened)
  expect(computer.pairings).toBeGreaterThan(before)
  computer.beforeAnswer = async () => {
    throw new Error('refused')
  }
  expect(await again()).toEqual({ status: 'failed' })
  expect(app.stored()).toEqual([STUDIO.publicKey])
})

it('refuses a code that is not from the computer that was tapped', async () => {
  const app = await signedInApp()
  cloud.answer = codeFor(OFFICE.publicKey)
  expect(await app.open(STUDIO)).toEqual({ status: 'failed' })
  expect(await app.hosts()).toEqual([])
})

it('says why a computer refuses, asking it once', async () => {
  const app = await signedInApp()
  const statuses = {
    company_rule: 'company-rule',
    phone_access_off: 'access-off',
    confirm_declined: 'declined',
    confirm_timeout: 'no-answer',
    phones_full: 'phones-full',
    expired: 'offline',
    from_a_newer_computer: 'failed'
  }
  for (const [reason, status] of Object.entries(statuses)) {
    cloud.answer = () => ({ v: 1, state: 'refused', reason })
    expect(await app.open(STUDIO), reason).toEqual({ status })
  }
  expect(cloud.asks).toHaveLength(Object.keys(statuses).length)

  const leave = new AbortController()
  cloud.answer = () => (leave.abort(), { v: 1, state: 'waiting' })
  expect(await app.open(STUDIO, leave.signal)).toEqual({ status: 'cancelled' })
})

it('gets a newer pass once when a computer refuses the first', async () => {
  const app = await signedInApp()
  vi.setSystemTime(Date.now() + 2 * 60_000)
  cloud.answer = () => ({ v: 1, state: 'refused', reason: 'pass_expired' })
  expect(await app.open(STUDIO)).toEqual({ status: 'failed' })
  expect(cloud.asks.map((ask) => ask.phonePass)).toEqual(['pass-1', 'pass-2'])
})

it('waits on when it asks too often', async () => {
  const app = await signedInApp()
  const leave = new AbortController()
  const reasons = ['pass_expired']
  cloud.answer = () => {
    vi.setSystemTime(Date.now() + 2 * 60_000)
    const reason = reasons.shift()
    if (reason) {
      return { v: 1, state: 'refused', reason }
    }
    setTimeout(() => leave.abort(), 20)
    return new Response(null, { status: 429 })
  }
  expect(await app.open(STUDIO, leave.signal)).toEqual({ status: 'cancelled' })
  expect(cloud.asks.map((ask) => ask.phonePass)).toEqual(['pass-1', 'pass-2'])
})

it('takes along at sign-out only the computers that came with the sign-in, at once', async () => {
  const app = await signedInApp()
  await scan(OFFICE.publicKey)
  await app.open(STUDIO)
  expect(await app.open(OFFICE)).toMatchObject({ status: 'opened' })
  expect(cloud.asks).toHaveLength(1)
  await app.phoneComputers.refresh()
  await app.hosts()
  await app.phoneAccount.signOut()
  const { peekHosts } = await import('../../host-catalog/host-store')
  expect(peekHosts()).toBeNull()
  expect(await app.hosts()).toEqual([OFFICE.publicKey])
  expect(app.phoneComputers.getState()).toEqual({ list: null, known: null, problem: null })
  await vi.waitFor(() => expect(app.stored()).toEqual([OFFICE.publicKey]))
})

it('removes nothing because the stored sign-in came back empty', async () => {
  const app = await signedInApp()
  await app.open(STUDIO)
  const signIn = device.keychain.get('orca.phone-account') ?? ''
  device.keychain.delete('orca.phone-account')
  const restarted = await startApp()
  expect(await restarted.phoneAccount.freshToken()).toEqual({ status: 'signed-out' })
  expect(restarted.stored()).toEqual([STUDIO.publicKey])
  expect(await restarted.hosts()).toEqual([])
  device.keychain.set('orca.phone-account', signIn)
  // A list asked for before the account has started waits for it.
  vi.resetModules()
  const { loadHosts } = await import('../../host-catalog/host-store')
  expect(await loadHosts()).toHaveLength(1)
})

it('has its computer back by itself after a start while the phone was locked', async () => {
  await (await signedInApp()).open(STUDIO)
  device.beforeKeychain = async () => {
    throw new Error('keychain is locked')
  }
  await startApp()
  const { followHostCatalog } = await import('../../host-catalog/follow-host-catalog')
  const reads: (string[] | undefined)[] = []
  const stop = followHostCatalog((catalog) => reads.push(catalog?.map((host) => host.publicKeyB64)))
  await vi.waitFor(() => expect(reads).toEqual([[]]))
  device.beforeKeychain = async () => {}
  device.onAppState.forEach((tell) => tell('active'))
  await vi.waitFor(() => expect(reads.at(-1)).toEqual([STUDIO.publicKey]))
  expect(cloud.asks).toHaveLength(1)
  stop()
})

it('does not take a sign-in that was started and left for a sign-out', async () => {
  const app = await signedInApp()
  await app.open(STUDIO)
  device.keychain.delete('orca.phone-account')
  const restarted = await startApp()
  browser.leaves = true
  expect(await restarted.phoneAccount.signIn()).toBe('cancelled')
  vi.setSystemTime(Date.now() + 24 * 60 * 60_000)
  // The next start drops the old try, which leaves nothing else to store.
  await startApp()
  await vi.waitFor(() =>
    expect(device.keychain.get('orca.phone-account')).toMatch('"attempt":null')
  )
  const again = await startApp()
  expect(again.phoneAccount.signInKey()).toBeUndefined()
  expect(again.stored()).toEqual([STUDIO.publicKey])
  expect(await again.hosts()).toEqual([])
  browser.leaves = false
  await again.phoneAccount.signIn()
  await vi.waitFor(() => expect(again.stored()).toEqual([]))
})

it('reads and keeps nothing of a computer whose sign-in is over', async () => {
  const app = await startApp(() => new Promise<void>(() => {}))
  await app.phoneAccount.signIn()
  await app.open(STUDIO)
  const [host] = JSON.parse(device.storage.get('orca:hosts') ?? '[]')
  device.storage.set('orca:hosts', JSON.stringify([{ ...host, lastKnownInstallationId: 'studio' }]))
  device.keychain.delete('orca.phone-account')
  vi.resetModules()
  const store = await import('../../host-catalog/host-store')
  expect(await store.loadHosts()).toEqual([])
  const { directPairingInstallationIds } =
    await import('../../host-descriptors/direct-pairing-installations')
  expect([...directPairingInstallationIds(null)]).toEqual([])
})

it('gives no computer of a sign-in that ends while the list is read', async () => {
  await (await signedInApp()).open(STUDIO)
  const app = await startApp()
  expect(await app.hosts()).toEqual([STUDIO.publicKey])
  vi.resetModules()
  const [reached, go] = [step(), step()]
  device.beforeKeychain = async (key) => {
    if (key.includes('host-')) {
      reached.resolve()
      await go.promise
    }
  }
  const { phoneAccount } = await import('../phone-account')
  await phoneAccount.load()
  const reading = (await import('../../host-catalog/host-store')).loadHosts()
  await reached.promise
  await phoneAccount.signOut()
  go.resolve()
  expect(await reading).toEqual([])
})

it('keeps what the sign-in had opened when a scan can’t store its token', async () => {
  const app = await signedInApp()
  const opened = await app.open(STUDIO)
  device.beforeKeychain = async (key) => {
    if (key.includes('host-') && !key.includes(opened.status === 'opened' ? opened.hostId : '')) {
      throw new Error('keychain is locked')
    }
  }
  await expect(scan(STUDIO.publicKey, { nearby: true })).rejects.toThrow()
  device.beforeKeychain = async () => {}
  expect(app.byCode()).toEqual([])
  expect(await app.hosts()).toEqual([STUDIO.publicKey])
})

it('shows no computer of a sign-in that is over, even if removing it never works', async () => {
  const stuck = () => new Promise<void>(() => {})
  const app = await startApp(stuck)
  await app.phoneAccount.signIn()
  await app.open(STUDIO)
  cloud.signInEnded = true
  vi.setSystemTime(Date.now() + 61 * 60_000)
  expect(await app.phoneAccount.freshToken()).toEqual({ status: 'signed-out' })
  expect(await app.hosts()).toEqual([])
  cloud.signInEnded = false
  await app.phoneAccount.signIn()
  cloud.answer = codeFor(OFFICE.publicKey)
  await app.open(OFFICE)
  expect(await app.hosts()).toEqual([OFFICE.publicKey])
  await app.phoneAccount.signOut()
  expect(await app.hosts()).toEqual([])

  const restarted = await startApp()
  await vi.waitFor(() => expect(restarted.stored()).toEqual([]))
})

const step = () => Promise.withResolvers<void>()

/** Holds the next request `method` to a computer until `go`. */
function holdNext(method: string) {
  const [reached, go] = [step(), step()]
  computer.beforeAnswer = async (asked) => {
    if (asked === method) {
      computer.beforeAnswer = async () => {}
      reached.resolve()
      await go.promise
    }
  }
  return { reached: reached.promise, go: go.resolve }
}

const recover = async () =>
  (await import('../../pairing/mobile-relay-pairing-recovery')).recoverMobileRelayPairing()

const STEPS = ['status.get', 'pairing.provisionRelay', 'pairing.getEndpoints']

it.each(STEPS)('shows no computer when the sign-out comes while one opens, at %s', async (at) => {
  const app = await signedInApp()
  const held = holdNext(at)
  const opening = app.open(STUDIO)
  await held.reached
  await app.phoneAccount.signOut()
  held.go()
  expect(await opening).toEqual({ status: 'signed-out' })
  await recover()
  expect(await app.hosts()).toEqual([])
})

it.each(STEPS)('keeps a computer that is scanned while the sign-in opens it, at %s', async (at) => {
  const app = await signedInApp()
  const held = holdNext(at)
  const opening = app.open(STUDIO)
  await held.reached
  await scan(STUDIO.publicKey)
  held.go()
  await opening
  expect(app.byCode()).toEqual([STUDIO.publicKey])
  await app.phoneAccount.signOut()
  expect(await app.hosts()).toEqual([STUDIO.publicKey])
})

it('keeps a computer that is scanned while its code is still out', async () => {
  const app = await signedInApp()
  const [reached, scanned] = [step(), step()]
  cloud.answer = async (ask) => {
    reached.resolve()
    await scanned.promise
    return codeFor(STUDIO.publicKey)(ask)
  }
  const opening = app.open(STUDIO)
  await reached.promise
  await scan(STUDIO.publicKey)
  scanned.resolve()
  expect(await opening).toEqual({ status: 'cancelled' })
  expect(app.byCode()).toEqual([STUDIO.publicKey])
  await app.phoneAccount.signOut()
  expect(await app.hosts()).toEqual([STUDIO.publicKey])
})

it.each([false, true])('gives way to a scan that is not done yet, nearby %s', async (nearby) => {
  const app = await signedInApp()
  const held = holdNext('status.get')
  const scanning = scan(STUDIO.publicKey, { nearby })
  await held.reached
  expect(await app.open(STUDIO)).toEqual({ status: 'failed' })
  held.go()
  await scanning
  expect(app.byCode()).toEqual([STUDIO.publicKey])
  await app.phoneAccount.signOut()
  expect(await app.hosts()).toEqual([STUDIO.publicKey])
})

it('ends an opening that hangs when another computer is scanned', async () => {
  const app = await signedInApp()
  const held = holdNext('pairing.provisionRelay')
  const opening = app.open(STUDIO)
  await held.reached
  await scan(OFFICE.publicKey)
  expect(await opening).toEqual({ status: 'cancelled' })
  expect(app.byCode()).toEqual([OFFICE.publicKey])
})

it('removes what the sign-in had opened once that computer is scanned', async () => {
  const removed: string[] = []
  const app = await startApp(async (remove, hostId) => {
    removed.push(hostId)
    await remove()
  })
  await app.phoneAccount.signIn()
  const opened = await app.open(STUDIO)
  await scan(STUDIO.publicKey)
  expect(await app.hosts()).toEqual([STUDIO.publicKey])
  // Removing it is what closes its connection and stops its notifications.
  await vi.waitFor(() => expect(app.stored()).toEqual([STUDIO.publicKey]))
  expect(removed).toEqual([opened.status === 'opened' && opened.hostId])
  expect(app.byCode()).toEqual([STUDIO.publicKey])
})

it('keeps a computer whose scan broke off and was finished by the opening', async () => {
  const app = await signedInApp()
  computer.beforeAnswer = async (method) => {
    if (method === 'pairing.getEndpoints') {
      throw new Error('connection lost')
    }
  }
  await expect(scan(STUDIO.publicKey)).rejects.toThrow()
  computer.beforeAnswer = async () => {}
  expect(await app.open(STUDIO)).toMatchObject({ status: 'opened' })
  expect(app.byCode()).toEqual([STUDIO.publicKey])
  await app.phoneAccount.signOut()
  expect(await app.hosts()).toEqual([STUDIO.publicKey])
})

/** An opening of the first computer that the person leaves just before it is stored. */
async function breakOff(app: Awaited<ReturnType<typeof signedInApp>>, again = false) {
  const leave = new AbortController()
  computer.beforeAnswer = async (method) => {
    if (method === 'pairing.getEndpoints') {
      computer.beforeAnswer = async () => {}
      leave.abort()
    }
  }
  const broken = await app.phoneComputers.open(STUDIO, leave.signal, undefined, again)
  expect(broken).toEqual({ status: 'cancelled' })
}

it('keeps a scanned computer when an older opening of it is finished later', async () => {
  const app = await signedInApp()
  await breakOff(app)
  await scan(STUDIO.publicKey, { nearby: true })
  expect(await recover()).toBe('recovered')
  expect(await recover()).toBe('none')
  expect(app.byCode()).toEqual([STUDIO.publicKey])
  await app.phoneAccount.signOut()
  expect(await app.hosts()).toEqual([STUDIO.publicKey])
})

it.each(['sign-out', 'new sign-in', 'scan'])(
  'leaves a scanned computer its owner’s when a broken-off opening is finished after a %s',
  async (then) => {
    const app = await signedInApp()
    await scan(STUDIO.publicKey)
    const entry = () => JSON.parse(device.storage.get('orca:hosts') ?? '[]')
    const before = entry()
    await breakOff(app, true)
    expect(entry()).toEqual(before)
    await (then === 'scan' ? scan(STUDIO.publicKey, { nearby: true }) : app.phoneAccount.signOut())
    if (then === 'new sign-in') {
      await app.phoneAccount.signIn()
    }
    const credentials = new Map(device.keychain)
    let next = await startApp()
    await recover()
    if (then === 'scan') {
      await next.phoneAccount.signOut()
    }
    // A start removes what belongs to a sign-in that is over.
    next = await startApp()
    expect(await recover()).toBe('none')
    expect([await next.hosts(), next.byCode()]).toEqual([[STUDIO.publicKey], [STUDIO.publicKey]])
    expect(entry()[0].id).toBe(before[0].id)
    const kept = [...credentials].filter(([key]) => key.includes(before[0].id))
    expect(kept.length).toBeGreaterThan(0)
    expect([...device.keychain]).toEqual(expect.arrayContaining(kept))
  }
)

it('leaves a scanned computer its owner’s when the sign-out comes as the opening is saved', async () => {
  const app = await signedInApp()
  await scan(STUDIO.publicKey)
  const [{ id }] = JSON.parse(device.storage.get('orca:hosts') ?? '[]')
  let leaving: Promise<void> | undefined
  device.beforeKeychain = async (key) => {
    // The new pairing's credentials are the last thing written before the entry.
    if (key.includes(id) && computer.pairings > 1 && computer.installs.size > 1) {
      leaving ??= app.phoneAccount.signOut()
    }
  }
  await app.phoneComputers.open(STUDIO, new AbortController().signal, undefined, true)
  expect(leaving).toBeDefined()
  await leaving
  expect([await app.hosts(), app.byCode()]).toEqual([[STUDIO.publicKey], [STUDIO.publicKey]])
})

it('does not finish an opening whose sign-in is over', async () => {
  const app = await signedInApp()
  await breakOff(app)
  await app.phoneAccount.signOut()
  const asked = vi.fn(async () => {})
  computer.beforeAnswer = asked
  expect(await recover()).toBe('abandoned')
  expect(await recover()).toBe('none')
  expect(asked).not.toHaveBeenCalled()
})

/** An opening that broke off and waits for the keychain, and a scan of the other computer to store. */
async function waitingOpening() {
  const before = await signedInApp()
  await breakOff(before)
  device.beforeKeychain = async (key) => {
    if (key === 'orca.phone-account') {
      throw new Error('keychain is locked')
    }
  }
  const app = await startApp()
  const { loadMobileRelayPairingJournal, saveMobileRelayPairingJournal } =
    await import('../../pairing/mobile-relay-pairing-journal-store')
  const { metadata, secrets } = (await loadMobileRelayPairingJournal())!
  const { openedBy: _openedBy, ...host } = metadata.host
  const scanned = {
    metadata: {
      ...metadata,
      journalId: 'scanned',
      host: { ...host, id: 'host-scanned', publicKeyB64: OFFICE.publicKey }
    },
    secrets: { ...secrets, journalId: 'scanned' }
  }
  const asked: string[] = []
  computer.beforeAnswer = async (_method, publicKey) => void asked.push(publicKey)
  expect(await recover()).toBe('deferred')
  expect(asked).toEqual([])
  device.beforeKeychain = async () => {}
  return { app, asked, saveScan: () => saveMobileRelayPairingJournal(scanned) }
}

it('finishes an opening only once it is known that its sign-in is still there', async () => {
  const { app } = await waitingOpening()
  await app.phoneAccount.load()
  await vi.waitFor(() => expect(app.stored()).toEqual([STUDIO.publicKey]))
})

it('leaves a scan alone that begins while an older opening is taken up again', async () => {
  const { app, asked, saveScan } = await waitingOpening()
  let saved: Promise<void> | undefined
  device.beforeKeychain = async (key) => {
    if (key === 'orca.mobile-relay.pairing-journal.v1') {
      saved ??= saveScan()
    }
  }
  await app.phoneAccount.load()
  await vi.waitFor(() => expect(asked).toContain(STUDIO.publicKey))
  await saved
  expect(asked).not.toContain(OFFICE.publicKey)
})

it('finishes a scan that broke off, also when asked while an older opening is looked for', async () => {
  const { app, saveScan } = await waitingOpening()
  await saveScan()
  const { recoverMobileRelayPairing } = await import('../../pairing/mobile-relay-pairing-recovery')
  let asking: ReturnType<typeof recoverMobileRelayPairing> | undefined
  // In the same moment as the retry of the older one, which listens first.
  app.phoneAccount.subscribe(() => (asking ??= recoverMobileRelayPairing()))
  await app.phoneAccount.load()
  await vi.waitFor(() => expect(asking).toBeDefined())
  expect(await asking).toBe('recovered')
  expect(app.byCode()).toEqual([OFFICE.publicKey])
})

it('takes along a computer whose QR code was scanned in vain', async () => {
  const app = await signedInApp()
  await app.open(STUDIO)
  // What the relay says of a computer that is off; a plain error would send the scan to the real network.
  const { RelayOuterError } =
    await import('../../../../src/shared/remote-runtime/relay/client/relay-e2ee-link')
  computer.beforeAnswer = () =>
    Promise.reject(new RelayOuterError(MOBILE_RELAY_CLOSE_CODE.HOST_OFFLINE))
  await expect(scan(STUDIO.publicKey)).rejects.toThrow()
  await app.phoneAccount.signOut()
  expect(await app.hosts()).toEqual([])
})

it.each([
  ['can’t be removed', () => Promise.reject(new Error('storage is full'))],
  ['takes forever', () => new Promise<void>(() => {})]
])('removes the others when one %s', async (_why, removeFirst) => {
  let first = ''
  const app = await startApp(async (remove, hostId) => {
    first ||= hostId
    await (first === hostId ? removeFirst() : remove())
  })
  await app.phoneAccount.signIn()
  await openBoth(app)
  await app.phoneAccount.signOut()
  await vi.waitFor(() => expect(app.stored()).toEqual([STUDIO.publicKey]))
  expect(await app.hosts()).toEqual([])
})

it('removes only what is over, whatever happens while it does', async () => {
  const [reached, go] = [step(), step()]
  const app = await startApp(async (remove) => {
    reached.resolve()
    await go.promise
    await remove()
  })
  await app.phoneAccount.signIn()
  await openBoth(app)
  await app.phoneAccount.signOut()
  await reached.promise
  await scan(STUDIO.publicKey)
  await app.phoneAccount.signIn()
  await app.open(OFFICE)
  go.resolve()
  await vi.waitFor(() => expect(app.stored()).toHaveLength(2))
  expect(await app.hosts()).toEqual([STUDIO.publicKey, OFFICE.publicKey].sort())
  await app.phoneAccount.signOut()
  await vi.waitFor(() => expect(app.stored()).toEqual([STUDIO.publicKey]))
})

it('stops waiting for a computer that is off when the person signs out', async () => {
  const app = await signedInApp()
  cloud.answer = () => ({ v: 1, state: 'waiting' })
  const opening = app.open(STUDIO)
  await vi.waitFor(() => expect(cloud.asks).toHaveLength(1))
  await app.phoneAccount.signOut()
  expect(await opening).toEqual({ status: 'signed-out' })
})

it('keeps what the new sign-in opened when an old opening ends late', async () => {
  const app = await signedInApp()
  const held = holdNext('status.get')
  const old = app.open(STUDIO)
  await held.reached
  await app.phoneAccount.signIn()
  expect(await app.open(STUDIO)).toMatchObject({ status: 'opened' })
  held.go()
  expect(await old).toEqual({ status: 'signed-out' })
  expect(await app.hosts()).toEqual([STUDIO.publicKey])
})

it.each(['status.get', 'pairing.getEndpoints'])(
  'opens one at a time: a second tap ends the first, at %s',
  async (at) => {
    const app = await signedInApp()
    const held = holdNext(at)
    const first = app.open(STUDIO)
    await held.reached
    expect(await app.open(STUDIO)).toMatchObject({ status: 'opened' })
    held.go()
    await first
    expect(app.stored()).toEqual([STUDIO.publicKey])
  }
)

it('never says there are no computers when the list could not be had', async () => {
  const app = await signedInApp()
  await app.phoneComputers.refresh()
  expect(app.phoneComputers.getState()).toMatchObject({ list: { keys: BOTH }, problem: null })
  const answers = [
    () => Response.json({ error: 'not_found' }, { status: 404 }),
    () => Response.json({ v: 1, serverNow: 1, computers: [{ name: 'from a newer service' }] }),
    () =>
      new Response('<html>Sign in to Wi-Fi</html>', { headers: { 'content-type': 'text/html' } })
  ]
  for (const list of answers) {
    cloud.list = list
    await app.phoneComputers.refresh()
    expect(app.phoneComputers.getState()).toMatchObject({
      list: { keys: BOTH },
      problem: 'unreachable'
    })
  }
  cloud.list = listOf()
  await app.phoneComputers.refresh()
  const none = { computers: [], keys: [], unused: [], complete: true, settled: true }
  expect(app.phoneComputers.getState()).toMatchObject({ list: none, problem: null })
  cloud.list = answers[0]!
  await app.phoneComputers.refresh()
  expect(app.phoneComputers.getState()).toMatchObject({ list: none, problem: 'unreachable' })
})

it('lets a late answer of the old account neither show nor end what the new one asked', async () => {
  const app = await signedInApp()
  const answers: ((response: Response) => void)[] = []
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
    url.endsWith('/v1/computers')
      ? new Promise<Response>((resolve) => answers.push(resolve))
      : answer(url, init)
  )
  const asked = (count: number) => vi.waitFor(() => expect(answers).toHaveLength(count))
  const old = app.phoneComputers.refresh()
  await asked(1)
  await app.phoneAccount.signOut()
  expect(await app.phoneAccount.signIn()).toBe('signed-in')
  const fresh = app.phoneComputers.refresh()
  await asked(2)
  answers[0]!(Response.json({ v: 1, serverNow: 1, computers: [STUDIO] }))
  await old
  expect(app.phoneComputers.getState()).toEqual({ list: null, known: null, problem: null })
  // Still the one that is on its way, so an older answer never lands after a newer one.
  expect(app.phoneComputers.refresh()).toBe(fresh)
  answers[1]!(Response.json({ v: 1, serverNow: 1, computers: [OFFICE] }))
  await fresh
  expect(app.phoneComputers.getState()).toMatchObject({ list: { keys: [OFFICE.publicKey] } })
})

it('only hides a computer that is missing in the list, and has it back as it was', async () => {
  const app = await signedInApp()
  const opened = await app.open(STUDIO)
  cloud.list = listOf()
  await app.phoneComputers.refresh()
  expect(await app.shown()).toEqual([])
  expect(app.stored()).toEqual([STUDIO.publicKey])
  cloud.list = listOf(STUDIO)
  await app.phoneComputers.refresh()
  expect(await app.shown()).toEqual([STUDIO.publicKey])
  expect(await app.open(STUDIO)).toEqual(opened)
  expect(computer.pairings).toBe(1)
})
