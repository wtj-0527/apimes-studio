// @orca-isolated-worker -- uses the inline environment store and closes the process-wide owner.
// Two real desktop services of one account, over a fake website and a fake connector.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import nacl from 'tweetnacl'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import type { DesktopPairing } from '#shared/apimes/desktop-remote'
import { openComputerCode } from '#shared/bots/sharing/bot-team-share-seal'
import type { ComputerOpenAnswer } from '#shared/connector-computer-contract'
import { NODE_PAIRED_E2EE_PRIMITIVES as E2EE } from '#shared/remote-runtime/e2ee/node/paired-e2ee-node-primitives'
import { listEnvironments } from '#shared/remote-runtime/host-store/runtime-environment-store'
import {
  closeEnvironmentStore,
  useInlineEnvironmentStoreForCli
} from '#shared/remote-runtime/host-store/runtime-environment-store-worker-client'
import type { OrcaRuntimeRpcServer } from '../../runtime/rpc/server/runtime-rpc'
import { DesktopApi, digest } from './desktop-api'
import { desktopLinks } from './desktop-links'
import { DesktopService } from './desktop-pairing'
import type { CallComputers } from './same-account-asker'
import type { DesktopPass } from './desktop-key-proof'
import { signAsk, type AskPayload } from './same-account-ask'

const root = vi.hoisted(() => ({ path: '' }))
const account = vi.hoisted(() => ({ trial: false }))
vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }))
vi.mock('../../orca-profiles/cloud-auth/active-team-capabilities', () => ({
  getActiveOrcaSessionAccount: () => 'ada',
  isActiveCloudFlagOn: () => true,
  getActiveCloudCapabilities: () => ({ desktopTrial: account.trial }),
  onTeamCapabilitiesInvalidated: () => () => {}
}))
vi.mock('../../runtime/environments/catalog/runtime-environment-registry-root', () => ({
  getRuntimeEnvironmentRegistryRoot: () => root.path
}))

type Invite = DesktopPairing & { code: string; only?: string; sessions: string[] }
/** The sign-in each device key uses now. */
let signIns: Map<string, string>
/** Which device key the website bound each sign-in to. */
let bound: Map<string, string>
let invites: Invite[]
let services: DesktopService[]
let numbered: number

/** The website: one open invitation per computer, claimed by whoever has the code. */
function website(caller: string, action: string, data: Record<string, unknown>) {
  const byClaim = (id: unknown) => invites.find((one) => one.claimId && one.claimId === id)
  const signIn = signIns.get(caller) ?? ''
  const found =
    byClaim(data.claimId ?? data.grantId) ?? invites.find((one) => one.inviteId === data.inviteId)
  if (['status', 'lease'].includes(action) && found && !found.sessions.includes(signIn)) {
    throw new Error('forbidden')
  }
  switch (action) {
    case 'lease':
      throw new Error(
        found?.state !== 'approved' ||
          found.sessions.some((one) => ![...signIns.values()].includes(one))
          ? 'revoked'
          : 'peer_offline'
      )
    case 'create': {
      const only = data.deviceKey === undefined ? undefined : String(data.deviceKey)
      if (only !== undefined && bound.get(String(data.deviceSession)) !== only) {
        throw new Error('device_unproven')
      }
      for (const one of invites) {
        if (one.hostKey === caller && ['open', 'pending'].includes(one.state)) {
          one.state = 'revoked'
        }
      }
      const id = `invite${++numbered}`
      const invite: Invite = {
        inviteId: id,
        code: `code-${id}`,
        state: 'open',
        expiresAt: Date.now() + 600_000,
        hostKey: caller,
        hostName: String(data.name),
        hostId: String(data.hostId),
        hostPublicKeyB64: String(data.hostPublicKeyB64),
        claimId: '',
        deviceKey: '',
        deviceId: '',
        deviceName: '',
        checkCode: '',
        grantId: '',
        revision: 0,
        only,
        sessions: [signIn]
      }
      invites.push(invite)
      return { ...invite, ...(only ? { deviceKey: only } : {}) }
    }
    case 'claim': {
      const invite = invites.find((one) => one.code === data.code)
      if (invite?.state !== 'open' || (invite.only && invite.only !== caller)) {
        throw new Error('invite_invalid')
      }
      const claimId = `claim-${invite.inviteId}`
      Object.assign(invite, {
        state: 'pending',
        claimId,
        grantId: claimId,
        deviceKey: caller,
        deviceId: digest(caller),
        deviceName: data.name,
        sessions: [...invite.sessions, signIn]
      })
      return { ...invite, ...(invite.only ? { locked: true } : {}) }
    }
    case 'status':
      if (!found) {
        throw new Error('forbidden')
      }
      return { ...found }
    case 'decide':
      Object.assign(found!, { state: data.approve ? 'approved' : 'denied', revision: 1 })
      return { ...found }
    case 'revoke':
      if (found && data.inviteId && found.claimId) {
        throw new Error('conflict')
      }
      if (found) {
        found.state = 'revoked'
      }
      return {}
    case 'incoming':
      return { grantIds: [] }
    default:
      throw new Error(`unexpected ${action}`)
  }
}

function computer(name: string, seed: number, mark?: string, login = `key-${name}`) {
  const keys = nacl.sign.keyPair.fromSeed(new Uint8Array(32).fill(seed))
  const local: DesktopApi['local'] = {
    secret: Buffer.from(keys.secretKey).toString('base64'),
    grants: [],
    revocations: []
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: nothing here seals a file or reads the config.
  const api = new DesktopApi({} as never, root.path, 'ada', local, '', {} as never)
  const signedIn = { now: true }
  api.save = async () => {}
  api.current = () => signedIn.now
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the fake website answers as the real one.
  api.call = (async (action: string, data: Record<string, unknown>) =>
    website(api.publicKey, action, data)) as DesktopApi['call']
  const hostKey = Buffer.alloc(32, seed).toString('base64')
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: pairing reads only these accessors.
  const server = {
    publishedComputerName: async () => name,
    getE2EEPublicKey: () => hostKey,
    getE2EEKeypair: () => null,
    getMobileSocketWiring: () => null
  } as unknown as OrcaRuntimeRpcServer
  const service = new DesktopService(api, server)
  const pass: DesktopPass = {
    userId: 'ada',
    deviceKey: api.publicKey,
    session: `session${seed}`,
    logins: [login]
  }
  bound.set(pass.session, pass.deviceKey)
  signIns.set(api.publicKey, pass.session)
  service.proof = { own: async () => JSON.stringify(pass), read: async (text) => JSON.parse(text) }
  services.push(service)
  return { name, api, local, hostKey, mark, service, signedIn, pass }
}
type Computer = ReturnType<typeof computer>

const MARK = { laptop: 'a'.repeat(64), other: 'b'.repeat(64), tower: 'c'.repeat(64) }
let sealed = E2EE.generateKeyPair()

function asks(from: Computer, to: Computer, change: Partial<AskPayload> = {}) {
  sealed = E2EE.generateKeyPair()
  const ask = signAsk(from.api, {
    v: 1,
    userId: 'ada',
    to: to.hostKey,
    sealKey: E2EE.encodeBase64(sealed.publicKey),
    nonce: `nonce-nonce-nonce-${++numbered}`,
    issuedAt: Date.now(),
    trial: false,
    name: from.name,
    pass: JSON.stringify(from.pass),
    ...(from.mark ? { mark: from.mark } : {}),
    ...change
  })
  return {
    requestId: `request${++numbered}`,
    accountId: 'ada',
    ask,
    expiresAt: Date.now() + 120_000
  }
}
const codeIn = (answer: unknown, requestId: string) => {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a refusal has no code, which then fails the test.
  const { sealedCode } = answer as { sealedCode: string }
  return openComputerCode(E2EE, { sealSecretKey: sealed.secretKey, sealed: sealedCode, requestId })!
}
const passes = (change: Partial<DesktopPass>) => JSON.stringify({ ...laptop.pass, ...change })
const refusal = (reason: string) => ({ v: 1, state: 'refused', reason })

/** The connector: lists `computers`, and passes one's ask to another. */
function connect(computers: Computer[], answers?: (answer: unknown) => unknown) {
  const states = new Map<string, unknown>()
  const row = (one: Computer) => ({
    computerId: one.name,
    name: one.name,
    platform: 'darwin',
    publicKey: one.hostKey,
    online: true,
    lastActiveAt: 1,
    installMark: one.mark,
    deviceKey: one.api.publicKey,
    opensToComputers: true
  })
  const callComputers: CallComputers = async (path, body, schema) => {
    const target = computers.find((one) => path === `/v1/computers/${one.name}/open`)
    const request = /opens\/([^?]+)/.exec(path)?.[1]
    if (target) {
      const requestId = `request${++numbered}`
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the asker under test made it.
      const { ask } = body as { ask: ReturnType<typeof signAsk> }
      const expiresAt = Date.now() + 120_000
      const answer = await target.service.answerComputer({
        requestId,
        accountId: 'ada',
        ask,
        expiresAt
      })
      states.set(requestId, answers ? answers(answer) : answer)
      return { ok: true, value: schema.parse({ requestId, serverNow: Date.now() }) }
    }
    return {
      ok: true,
      value: schema.parse(
        request ? states.get(request) : { v: 1, serverNow: 1, computers: computers.map(row) }
      )
    }
  }
  desktopLinks.callComputers = callComputers
}

const settle = () => vi.advanceTimersByTimeAsync(2000)
let direct = true
let laptop: Computer
let tower: Computer

beforeAll(useInlineEnvironmentStoreForCli)
afterAll(closeEnvironmentStore)
beforeEach(async () => {
  root.path = await mkdtemp(join(tmpdir(), 'same-account-'))
  vi.useFakeTimers({ shouldAdvanceTime: true })
  invites = []
  bound = new Map()
  signIns = new Map()
  services = []
  numbered = 0
  direct = true
  account.trial = false
  desktopLinks.allowsDirect = () => direct
  laptop = computer('laptop', 1, MARK.laptop)
  tower = computer('tower', 2, MARK.tower)
  connect([laptop, tower])
})
afterEach(async () => {
  services.forEach((service) => service.stop())
  delete desktopLinks.allowsDirect
  delete desktopLinks.callComputers
  delete desktopLinks.installMark
  vi.useRealTimers()
  await rm(root.path, { recursive: true, force: true })
})

const open = (from: Computer, computerId: string, same?: boolean) =>
  from.service.command({
    action: 'open',
    computerId,
    trial: false,
    token: `open${++numbered}`,
    ...(same === undefined ? {} : { same })
  })
const answered = async (from: Computer, change?: Partial<AskPayload>) => {
  const given = await tower.service.answerComputer(asks(from, tower, change))
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: narrows only what the test compares.
  return (given as ComputerOpenAnswer).state === 'opened' ? 'opened' : given
}
/** What the user is told when `grant` first connects. */
const connected = (at: Computer, grantId: string) => at.service['connected'](grantId, 'relay')

it('connects in one click, with nobody at the other computer', async () => {
  const claimed = await open(laptop, 'tower')
  expect(claimed.state).toBe('pending')
  await settle()
  const joined = await laptop.service.command({ action: 'status', id: claimed.claim!.id })
  expect(await listEnvironments(root.path)).toMatchObject([
    { id: joined.environmentId, name: 'tower' }
  ])
  expect(tower.local.grants).toMatchObject([{ deviceKey: laptop.api.publicKey, announce: true }])
})

it('refuses and voids a code another computer of the account claims', async () => {
  const third = computer('third', 3, MARK.other)
  const ask = asks(laptop, tower)
  const code = codeIn(await tower.service.answerComputer(ask), ask.requestId)
  await expect(third.api.call('claim', { code, name: 'third' })).rejects.toThrow('invite_invalid')
  // Even where the website did not lock it, the computer itself does.
  delete invites[0]!.only
  await third.api.call('claim', { code, name: 'third' })
  await settle()
  expect(invites.map((one) => one.state)).toEqual(['revoked'])
  expect(tower.local.grants).toEqual([])
  await expect(laptop.api.call('claim', { code, name: 'laptop' })).rejects.toThrow('invite_invalid')
})

it('answers only an ask its computer just signed for this one, once', async () => {
  const good = asks(laptop, tower)
  const answer = await tower.service.answerComputer(good)
  expect(answer).toMatchObject({ state: 'opened' })
  // A lost answer goes again unchanged; the same ask under another request does not.
  expect(await tower.service.answerComputer(good)).toEqual(answer)
  const other = computer('other', 3)
  const changed = asks(laptop, tower)
  const payload = JSON.parse(Buffer.from(changed.ask.payload, 'base64url').toString())
  const resealed = Buffer.from(JSON.stringify({ ...payload, sealKey: other.hostKey }))
  const bad = [
    { ...good, requestId: 'copied' },
    { ...changed, ask: { ...changed.ask, payload: resealed.toString('base64url') } },
    { ...changed, ask: { ...changed.ask, deviceKey: other.api.publicKey } },
    asks(laptop, other),
    asks(laptop, tower, { userId: 'bob' }),
    asks(laptop, tower, { issuedAt: Date.now() - 151_000 }),
    asks(laptop, tower, { issuedAt: Date.now() + 61_000 })
  ]
  for (const ask of bad) {
    expect(await tower.service.answerComputer(ask)).toEqual(refusal('expired'))
  }
  expect(invites).toHaveLength(1)
})

it.each(['turns the switch off', 'signs out', 'removes the computer'])(
  'approves nothing once the user %s after the code was made',
  async (what) => {
    const ask = asks(laptop, tower)
    const code = codeIn(await tower.service.answerComputer(ask), ask.requestId)
    await laptop.api.call('claim', { code, name: 'laptop' })
    if (what === 'signs out') {
      tower.signedIn.now = false
      tower.service.suspend()
    } else if (what === 'removes the computer') {
      tower.local.removed = [{ deviceKey: laptop.api.publicKey, name: 'laptop', state: 'removed' }]
    } else {
      direct = false
    }
    await settle()
    expect(tower.local.grants).toEqual([])
    tower.signedIn.now = true
    tower.service.resume()
    await settle()
    expect(invites.map((one) => one.state)).toEqual(['revoked'])
  }
)

it('keeps a removed computer out under a new key too, until it is allowed here', async () => {
  const joined = await open(laptop, 'tower')
  await settle()
  await tower.service.command({ action: 'removeComputer', id: laptop.api.publicKey })
  expect(tower.local.grants).toEqual([])
  expect(tower.local.revocations).toEqual([])
  expect(invites.find((one) => one.claimId === joined.claim!.id)?.state).toBe('revoked')
  const removed = refusal('computer_removed')
  const wiped = computer('laptop', 4, MARK.laptop, 'key-new')
  const unmarked = computer('unmarked', 5)
  expect(await answered(laptop)).toEqual(removed)
  expect(await answered(wiped)).toEqual(removed)
  expect(await answered(unmarked)).toEqual(removed)
  const listed = async () => (await tower.service.command({ action: 'list' })).removed
  expect(await listed()).toEqual([
    { id: laptop.api.publicKey, name: 'laptop' },
    { id: unmarked.api.publicKey, name: 'unmarked', unsure: true }
  ])
  expect(await answered(computer('other', 6, MARK.other))).toBe('opened')
  await vi.advanceTimersByTimeAsync(50_000)
  await tower.service.command({ action: 'allowComputer', id: laptop.api.publicKey })
  expect(await answered(wiped)).toBe('opened')
})

it('keeps out every computer it can’t tell from a removed one that gave no mark', async () => {
  tower.local.removed = [{ deviceKey: 'gone', name: 'old', state: 'removed' }]
  expect(await tower.service.answerComputer(asks(laptop, tower))).toEqual(
    refusal('computer_removed')
  )
  expect(invites).toEqual([])
})

it('gives no code to a key the website didn’t bind to a sign-in of this account', async () => {
  const forged = nacl.sign.keyPair.fromSeed(new Uint8Array(32).fill(9))
  const attacker = {
    ...laptop,
    api: Object.assign(Object.create(laptop.api), {
      publicKey: Buffer.from(forged.publicKey).toString('base64url'),
      sign: (input: Uint8Array) => nacl.sign.detached(input, forged.secretKey)
    })
  }
  const unproven = refusal('device_unproven')
  // This computer refuses it by itself, even if the website would not.
  bound.set(laptop.pass.session, attacker.api.publicKey)
  expect(await answered(attacker)).toEqual(unproven)
  bound.set(laptop.pass.session, laptop.api.publicKey)
  expect(await answered(laptop, { pass: undefined })).toEqual(unproven)
  expect(await answered(laptop, { pass: passes({ userId: 'bob' }) })).toEqual(unproven)
  expect(invites).toEqual([])
  // Its sign-in ended since: the website still holds the last word.
  bound.delete(laptop.pass.session)
  expect(await answered(laptop)).toEqual(unproven)
  expect(invites).toEqual([])
})

it('hands out no code a website didn’t lock, and claims none', async () => {
  const create = tower.api.call
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: an older website, which ignores the field.
  tower.api.call = (async (action: string, data: object) =>
    create(action, { ...data, deviceKey: undefined })) as DesktopApi['call']
  expect(await answered(laptop)).toEqual(refusal('failed'))
  await settle()
  expect(invites.map((one) => one.state)).toEqual(['revoked'])
  // Nor one that comes back locked to another computer.
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the echo differs.
  tower.api.call = (async (action: string, data: object) => {
    const made = await create<object>(action, data)
    return action === 'create' ? { ...made, deviceKey: tower.api.publicKey } : made
  }) as DesktopApi['call']
  expect(await answered(laptop)).toEqual(refusal('failed'))
  await settle()
  expect(invites.map((one) => one.state)).toEqual(['revoked', 'revoked'])
  tower.api.call = create
  const shared = (await tower.service.command({ action: 'create' })).invite!
  connect([laptop, tower], () => {
    throw new Error('unused')
  })
  laptop.service.computers.open = async () => ({ code: shared.code, publicKey: tower.hostKey })
  await expect(open(laptop, 'tower')).rejects.toThrow('invalid_proof')
  await settle()
  expect(invites.at(-1)?.state).toBe('revoked')
})

it('ends every connection of a removed computer, whichever notice was used', async () => {
  const removeLaptop = () =>
    tower.service.command({ action: 'removeComputer', id: laptop.api.publicKey })
  await expect(removeLaptop()).rejects.toThrow('computer_not_found')
  const first = await open(laptop, 'tower')
  await settle()
  connected(tower, first.claim!.id)
  // It left by itself, so nothing is listed, and it could come straight back.
  await tower.service['forget'](tower.local.grants[0]!)
  await removeLaptop()
  expect(await answered(laptop)).toEqual(refusal('computer_removed'))
})

it('keeps a removed computer out by its key, its install or its sign-in alone', async () => {
  await open(laptop, 'tower')
  await settle()
  await tower.service.command({ action: 'removeComputer', id: laptop.api.publicKey })
  const removed = refusal('computer_removed')
  const others = { logins: ['key-new'] }
  expect(await answered(laptop, { mark: MARK.other, pass: passes(others) })).toEqual(removed)
  expect(await answered(computer('b', 5, MARK.laptop, 'key-b'))).toEqual(removed)
  expect(await answered(computer('c', 6, MARK.other, 'key-laptop'))).toEqual(removed)
  // The sign-ins it showed since count too.
  expect(await answered(computer('d', 8, MARK.other, 'key-new'))).toEqual(removed)
  expect(await answered(computer('e', 9, MARK.other, 'key-e'))).toBe('opened')
})

it('ends what was allowed for an earlier key when the same computer is removed again', async () => {
  const wiped = computer('laptop', 4, MARK.laptop, 'key-new')
  tower.local.removed = [
    { deviceKey: laptop.api.publicKey, mark: MARK.laptop, name: 'laptop', state: 'allowed' }
  ]
  connect([wiped, tower])
  desktopLinks.installMark = async () => MARK.laptop
  await open(wiped, 'tower')
  await settle()
  await tower.service.command({ action: 'removeComputer', id: wiped.api.publicKey })
  expect(await answered(laptop)).toEqual(refusal('computer_removed'))
  expect((await tower.service.command({ action: 'list' })).removed).toHaveLength(1)
})

/** Nobody but its person types the code: the invitation is locked to no key. */
async function usesCode(from: Computer) {
  const { code } = (await tower.service.command({ action: 'create' })).invite!
  await from.api.call('claim', { code, name: from.name })
  await settle()
}

it.each(['before', 'after'])(
  'lets in only the key that used a pairing code, its install told %s that',
  async (told) => {
    const tell = () => tower.service.command({ action: 'computers' })
    const thief = computer('thief', 5, MARK.laptop, 'key-thief')
    desktopLinks.installMark = async () => MARK.laptop
    await open(thief, 'tower')
    await settle()
    await tower.service.command({ action: 'removeComputer', id: thief.api.publicKey })
    const removed = refusal('computer_removed')
    expect(await answered(thief)).toEqual(removed)
    expect(await answered(laptop)).toEqual(removed)
    await vi.advanceTimersByTimeAsync(50_000)

    if (told === 'before') {
      await tell()
    }
    await usesCode(laptop)
    await tell()
    expect(await answered(thief)).toEqual(removed)
    expect(await answered(laptop)).toBe('opened')
    expect((await tower.service.command({ action: 'list' })).removed).toEqual([
      { id: thief.api.publicKey, name: 'thief' }
    ])
  }
)

it('checks again who was removed once the account tells the installs', async () => {
  const earlier = computer('laptop', 4, MARK.laptop, 'key-earlier')
  const asker = computer('laptop', 5, MARK.laptop, 'key-asker')
  const entry = { deviceKey: laptop.api.publicKey, name: 'laptop', state: 'removed' as const }
  tower.local.removed = [
    { ...entry, deviceKey: earlier.api.publicKey, mark: MARK.laptop, state: 'allowed' },
    { ...entry, deviceKey: asker.api.publicKey, state: 'unsure' },
    entry
  ]
  connect([laptop, { ...asker, name: 'asker' }, tower])
  await tower.service.command({ action: 'computers' })
  expect(await answered(earlier)).toEqual(refusal('computer_removed'))
  expect((await tower.service.command({ action: 'list' })).removed).toEqual([
    { id: laptop.api.publicKey, name: 'laptop' }
  ])
})

it('checks again after the website approved', async () => {
  const ask = asks(laptop, tower)
  const code = codeIn(await tower.service.answerComputer(ask), ask.requestId)
  await laptop.api.call('claim', { code, name: 'laptop' })
  const call = tower.api.call
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: passes everything on unchanged.
  tower.api.call = (async (action: string, data: object) => {
    const answer = await call(action, data)
    direct = direct && action !== 'decide'
    return answer
  }) as DesktopApi['call']
  await settle()
  expect(tower.local.grants).toEqual([])
  expect(invites.map((one) => one.state)).toEqual(['revoked'])
})

/** The other computer turns this one away, as its first request there finds out. */
async function turnedAway(from: Computer, environmentId: string, hostKey: string) {
  const open = from.service.connect(environmentId, hostKey, [])
  const quiet = () => {}
  open!({
    onTransportOpen: quiet,
    onAuthenticating: quiet,
    onAuthenticated: quiet,
    onText: quiet,
    onBinary: quiet,
    onAnswer: quiet,
    onClosed: quiet
  })
  await settle()
}
async function pairs(from: Computer, to: string) {
  const claimed = await open(from, to)
  await settle()
  const { id } = claimed.claim!
  const { environmentId } = await from.service.command({ action: 'status', id })
  connected(from, id)
  await settle()
  return environmentId!
}

it('goes on with the same saved computers after one of them signed in again', async () => {
  const there = await pairs(laptop, 'tower')
  const back = await pairs(tower, 'laptop')
  signIns.set(tower.api.publicKey, 'session-new')
  bound.delete(tower.pass.session)
  Object.assign(tower.pass, { session: 'session-new', logins: ['session-new'] })
  bound.set('session-new', tower.api.publicKey)

  await turnedAway(laptop, there, tower.hostKey)
  await turnedAway(tower, back, laptop.hostKey)
  expect(laptop.local.grants.filter((g) => g.environmentId)).toEqual([])
  expect(tower.local.grants.filter((g) => g.environmentId)).toEqual([])
  for (const [from, name] of [
    [laptop, 'tower'],
    [tower, 'laptop']
  ] as const) {
    expect((await from.service.command({ action: 'computers' })).computers).toMatchObject([
      { id: name, saved: true }
    ])
  }
  expect(await pairs(laptop, 'tower')).toBe(there)
  expect(await pairs(tower, 'laptop')).toBe(back)
  expect((await listEnvironments(root.path)).map((one) => one.id).sort()).toEqual(
    [there, back].sort()
  )
  // Each lists the other once in each direction, with nothing left of the pairing before.
  for (const one of [laptop, tower]) {
    expect(one.local.grants).toHaveLength(2)
    expect((await one.service.command({ action: 'computers' })).computers).toEqual([])
  }
})

it('forgets a computer that removed this one', async () => {
  const there = await pairs(laptop, 'tower')
  await tower.service.command({ action: 'removeComputer', id: laptop.api.publicKey })
  await settle()
  await turnedAway(laptop, there, tower.hostKey)
  expect(await listEnvironments(root.path)).toEqual([])
})

it('stops answering when many computers ask', async () => {
  direct = false
  const asked = Array.from({ length: 21 }, (_, i) => computer(`c${i}`, 20 + i))
  const states: unknown[] = []
  for (const one of asked) {
    states.push(await answered(one))
  }
  expect(states.slice(0, 20)).toEqual(Array(20).fill(refusal('direct_off')))
  expect(states[20]).toEqual(refusal('too_many'))
})

it('stops answering a computer that asks again and again', async () => {
  direct = false
  const states: unknown[] = []
  for (let i = 0; i < 7; i++) {
    states.push(await tower.service.answerComputer(asks(laptop, tower)))
  }
  expect(states.slice(0, 6)).toEqual(Array(6).fill(refusal('direct_off')))
  expect(states[6]).toEqual(refusal('too_many'))
})

it('never shows the code made for one computer in the Share window', async () => {
  const shared = (await tower.service.command({ action: 'create' })).invite!
  const ask = asks(laptop, tower)
  const code = codeIn(await tower.service.answerComputer(ask), ask.requestId)
  expect((await tower.service.command({ action: 'create' })).invite).toBeUndefined()
  expect(await tower.service.answerComputer(asks(laptop, tower))).toBe('later')
  await vi.advanceTimersByTimeAsync(50_000)
  const next = (await tower.service.command({ action: 'create' })).invite!
  expect(new Set([shared.code, code, next.code]).size).toBe(3)
  expect(invites.map((one) => one.state)).toEqual(['revoked', 'revoked', 'open'])
})

it('starts no trial that the asker was not told about', async () => {
  account.trial = true
  expect(await tower.service.answerComputer(asks(laptop, tower))).toEqual(refusal('trial_needed'))
  expect(invites).toEqual([])
  expect(await tower.service.answerComputer(asks(laptop, tower, { trial: true }))).toMatchObject({
    state: 'opened'
  })
})

it('gives up a claim on any computer but the one that was chosen', async () => {
  const other = computer('other', 3, MARK.other)
  connect([{ ...tower, hostKey: other.hostKey, service: tower.service }])
  tower.service['server'].getE2EEPublicKey = () => other.hostKey
  const create = tower.api.call
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the key in the invitation is changed.
  tower.api.call = (async (action: string, data: object) =>
    create(
      action,
      action === 'create'
        ? { ...data, hostId: digest(laptop.hostKey).slice(0, 16), hostPublicKeyB64: laptop.hostKey }
        : data
    )) as DesktopApi['call']
  await expect(open(laptop, 'tower')).rejects.toThrow('invalid_proof')
  await settle()
  expect(await listEnvironments(root.path)).toEqual([])
  expect(invites.map((one) => one.state)).not.toContain('approved')
})

it('keeps the saved computer when the other one’s data was wiped', async () => {
  const joined = await open(laptop, 'tower')
  await settle()
  const saved = await laptop.service.command({ action: 'status', id: joined.claim!.id })
  expect((await laptop.service.command({ action: 'computers' })).computers).toEqual([])
  const wiped = { ...computer('tower', 7, MARK.tower), name: 'wiped' }
  connect([laptop, wiped])
  expect((await laptop.service.command({ action: 'computers' })).computers).toMatchObject([
    { id: 'wiped', replaces: { name: 'tower' } }
  ])
  const again = await open(laptop, 'wiped', true)
  await settle()
  const { id } = again.claim!
  await laptop.service.command({ action: 'status', id })
  const keys = async () =>
    (await listEnvironments(root.path)).map((one) => [one.id, one.endpoints[0]?.publicKeyB64])
  expect(await keys()).toEqual([[saved.environmentId, wiped.hostKey]])
  // It never connected, so the pairing that worked is back, grant and all.
  await vi.advanceTimersByTimeAsync(36_000)
  expect(await laptop.service.command({ action: 'finishFirst', id })).toMatchObject({
    restored: true
  })
  expect(await keys()).toEqual([[saved.environmentId, tower.hostKey]])
  expect(laptop.local.grants.map((g) => g.grantId)).toEqual([joined.claim!.id])
  expect(invites.find((one) => one.claimId === joined.claim!.id)?.state).toBe('approved')

  const last = await open(laptop, 'wiped', true)
  await settle()
  await laptop.service.command({ action: 'status', id: last.claim!.id })
  connected(laptop, last.claim!.id)
  await settle()
  expect(await keys()).toEqual([[saved.environmentId, wiped.hostKey]])
  expect(laptop.local.grants.map((g) => g.grantId)).toEqual([last.claim!.id])
  expect(invites.find((one) => one.claimId === joined.claim!.id)?.state).toBe('revoked')
})

it('puts the earlier pairing back when the app quit before the new one connected', async () => {
  const joined = await open(laptop, 'tower')
  await settle()
  await laptop.service.command({ action: 'status', id: joined.claim!.id })
  await laptop.service.command({ action: 'computers' })
  const wiped = { ...computer('tower', 7, MARK.tower), name: 'wiped' }
  connect([laptop, wiped])
  const again = await open(laptop, 'wiped', true)
  await settle()
  await laptop.service.command({ action: 'status', id: again.claim!.id })
  laptop.service.stop()
  services.push(new DesktopService(laptop.api, laptop.service['server']))
  await vi.waitFor(async () => {
    expect(await listEnvironments(root.path)).toMatchObject([
      { endpoints: [{ publicKeyB64: tower.hostKey }] }
    ])
    expect(laptop.local.grants.map((g) => g.grantId)).toEqual([joined.claim!.id])
  })
})

it('keeps both when its person didn’t say they are one computer', async () => {
  const joined = await open(laptop, 'tower')
  await settle()
  await laptop.service.command({ action: 'status', id: joined.claim!.id })
  await laptop.service.command({ action: 'computers' })
  const copy = { ...computer('tower', 7, MARK.tower), name: 'copy' }
  connect([laptop, copy])
  const again = await open(laptop, 'copy')
  await settle()
  await laptop.service.command({ action: 'status', id: again.claim!.id })
  expect(await listEnvironments(root.path)).toHaveLength(2)
})
