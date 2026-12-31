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

type Invite = DesktopPairing & { code: string }
let invites: Invite[]
let services: DesktopService[]
let numbered: number

/** The website: one open invitation per computer, claimed by whoever has the code. */
function website(caller: string, action: string, data: Record<string, unknown>) {
  const byClaim = (id: unknown) => invites.find((one) => one.claimId && one.claimId === id)
  const found = byClaim(data.claimId) ?? invites.find((one) => one.inviteId === data.inviteId)
  switch (action) {
    case 'create': {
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
        revision: 0
      }
      invites.push(invite)
      return { ...invite }
    }
    case 'claim': {
      const invite = invites.find((one) => one.code === data.code)
      if (invite?.state !== 'open') {
        throw new Error('invite_invalid')
      }
      const claimId = `claim-${invite.inviteId}`
      Object.assign(invite, {
        state: 'pending',
        claimId,
        grantId: claimId,
        deviceKey: caller,
        deviceId: digest(caller),
        deviceName: data.name
      })
      return { ...invite }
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

function computer(name: string, seed: number, mark?: string) {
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
  services.push(service)
  return { name, api, local, hostKey, mark, service, signedIn }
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
  vi.useRealTimers()
  await rm(root.path, { recursive: true, force: true })
})

const open = (from: Computer, computerId: string) =>
  from.service.command({ action: 'open', computerId, trial: false, token: `open${++numbered}` })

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
  const answer = async (from: Computer) =>
    tower.service.answerComputer(asks(from, tower)).then((given) =>
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: narrows only what the test compares.
      (given as ComputerOpenAnswer).state === 'opened' ? 'opened' : given
    )
  const joined = await open(laptop, 'tower')
  await settle()
  await tower.service.command({ action: 'revoke', id: joined.claim!.id })
  const removed = refusal('computer_removed')
  const wiped = computer('laptop', 4, MARK.laptop)
  const unmarked = computer('unmarked', 5)
  expect(await answer(laptop)).toEqual(removed)
  expect(await answer(wiped)).toEqual(removed)
  expect(await answer(unmarked)).toEqual(removed)
  const listed = async () => (await tower.service.command({ action: 'list' })).removed
  expect(await listed()).toEqual([
    { id: laptop.api.publicKey, name: 'laptop' },
    { id: unmarked.api.publicKey, name: 'unmarked', unsure: true }
  ])
  expect(await answer(computer('other', 6, MARK.other))).toBe('opened')
  await vi.advanceTimersByTimeAsync(50_000)
  await tower.service.command({ action: 'allowComputer', id: laptop.api.publicKey })
  expect(await answer(wiped)).toBe('opened')
})

it('keeps out every computer it can’t tell from a removed one that gave no mark', async () => {
  tower.local.removed = [{ deviceKey: 'gone', name: 'old', state: 'removed' }]
  expect(await tower.service.answerComputer(asks(laptop, tower))).toEqual(
    refusal('computer_removed')
  )
  expect(invites).toEqual([])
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
    { id: 'wiped', replaces: saved.environmentId }
  ])
  const again = await open(laptop, 'wiped')
  await settle()
  await laptop.service.command({ action: 'status', id: again.claim!.id })
  const environments = await listEnvironments(root.path)
  expect(environments).toMatchObject([
    { id: saved.environmentId, endpoints: [{ publicKeyB64: wiped.hostKey }] }
  ])
})
