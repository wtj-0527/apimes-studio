// A teammate's connection on a direct route, end to end: the real host and client, with a stand-in
// relay cell, cloud and direct channel. It must never do, lose or repeat what the relay would not,
// and must end inside 30 seconds of whatever let it exist.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { DesktopRoute } from '#shared/apimes/desktop-remote'
import type { ShareDirectDial } from '#shared/apimes/link-path/share-path-client'
import { SHARE_SCOPED } from '#shared/bots/sharing/bot-share-rpc-methods'
import type { ConnectorCloud } from '../../../connector-cloud/connector-cloud'
import type { PeerSocket } from '#shared/apimes/p2p/peer-socket'
import { withTeamSharingOn } from '../../../bots/team-share/team-sharing-switch.test-fixture'
import { defineMethod } from '../core'
import { EAGER_RPC_METHODS } from '../methods/eager-rpc-method-registry'
import { PAIRING_METHODS } from '../methods/pairing/pairing'
import { directChannels } from '../testing/direct-channels.test-fixtures'
import { startShareHostBehindCappedCell } from '../testing/share-host-behind-capped-cell.test-fixtures'
import { teammateDesktop } from '../testing/teammate-desktop.test-fixtures'

withTeamSharingOn()

const cleanups: (() => Promise<void> | void)[] = []
beforeEach(() => {
  vi.useFakeTimers({
    shouldAdvanceTime: true,
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance']
  })
})
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).toReversed()) {
    await cleanup()
  }
  vi.useRealTimers()
})

/** Waits for `done`, moving the test's clock `step` ms at a time, and says how long it took there. */
async function until(done: () => boolean, step = 0, most = 5_000): Promise<number> {
  const from = performance.now()
  while (!done()) {
    if (performance.now() - from > most) {
      throw new Error('it never happened')
    }
    if (step) {
      await vi.advanceTimersByTimeAsync(step)
    }
    await new Promise((resolve) => setImmediate(resolve))
  }
  return performance.now() - from
}

async function setUp() {
  const ran: string[] = []
  // Named as a call a teammate may make.
  const count = defineMethod({
    name: 'google.status',
    permission: 'workspace',
    share: SHARE_SCOPED,
    callers: { phone: 'paired-desktop', teammate: { class: 'filtered', hostWindow: 'none' } },
    params: z.object({ tag: z.string() }),
    handler: async ({ tag }) => {
      ran.push(tag)
      return { tag, padding: 'x'.repeat(20_000) }
    }
  })
  const host = await startShareHostBehindCappedCell(cleanups, {
    bots: ['bot', 'other'],
    accounts: ['ann'],
    capacity: 4,
    methods: [
      ...[...new Set([...EAGER_RPC_METHODS, ...PAIRING_METHODS])].filter(
        (method) => String(method.name) !== count.name
      ),
      count
    ]
  })
  const cloud = { direct: true, guestActive: true, up: true, asked: 0 }
  const call = async (_path: string, body: { shareIds: string[] }) => {
    cloud.asked++
    return cloud.up
      ? {
          ok: true,
          value: {
            v: 1,
            shares: body.shareIds.map((shareId) => ({
              shareId,
              direct: cloud.direct && cloud.guestActive,
              guestActive: cloud.guestActive
            }))
          }
        }
      : { ok: false, status: null, error: null, retryAfterMs: null }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a share's connection only makes calls.
  vi.spyOn(host.runtime, 'getConnectorCloud').mockReturnValue({ call } as unknown as ConnectorCloud)
  const direct = directChannels()
  let route: DesktopRoute | undefined
  const teammate = (allowed: boolean, dial = direct.dial, share = allowed ? 0 : 1) =>
    teammateDesktop(
      host,
      cleanups,
      allowed ? { dial, onRoute: (next) => (route = next) } : undefined
    ).shareLink(host.shares[share]!)
  let link: ReturnType<typeof teammate>
  const open = async (allowed = true, dial?: ShareDirectDial, share?: number) => {
    link = teammate(allowed, dial, share)
    const opened = link.open()
    await until(() => opened.channel?.state() !== 'connecting')
    let settled: unknown
    void opened.live.then((value) => (settled = value))
    await until(() => settled !== undefined)
    let last = 0
    expect(settled).toBe(true)
    const ask = async (method: string, params?: unknown) => {
      const id = `ask-${++last}`
      expect(opened.channel!.sendText(JSON.stringify({ id, method, params }))).toBe(true)
      const find = () => opened.answers().find((text) => JSON.parse(text).id === id)
      await until(() => find() !== undefined)
      return JSON.parse(find()!)
    }
    return { ...opened, settled, ask }
  }
  const openDirect = async () => {
    const opened = await open()
    await opened.ask('google.status', { tag: 'first' })
    await until(() => route === 'peer', 20)
    ran.length = 0
    return opened
  }
  return {
    host,
    cloud,
    direct,
    ran,
    open,
    openDirect,
    again: () => link.open(),
    route: () => route
  }
}

const count = (tag: string) => JSON.stringify({ id: tag, method: 'google.status', params: { tag } })

it('gives a request the same answer on either route, and the direct one no owner access', async () => {
  const t = await setUp()
  const relayed = await t.open(false)
  const calls: [string, unknown][] = [
    ['google.status', { tag: 'x' }],
    ['pairing.listDevices', undefined],
    ['pairing.createOffer', {}],
    ['worktree.list', {}],
    ['worktree.create', { repo: 'x', name: 'x' }],
    ['terminal.create', { worktree: 'x' }],
    ['terminal.send', { terminal: 'x', text: 'x' }],
    ['files.read', { worktree: 'x', relativePath: '/etc/passwd' }],
    ['repo.list', undefined],
    ['settings.get', undefined],
    ['bots.list', undefined],
    ['bots.setShares', { botId: 'bot', shares: [] }],
    ['p2pDiagnostics.open', { sessionId: 'x', offerSdp: 'x' }],
    ['no.such.method', undefined]
  ]
  const outcomes = async (ask: typeof relayed.ask) => {
    const found: Record<string, string> = {}
    for (const [method, params] of calls) {
      const { ok, error } = await ask(method, params)
      found[method] = ok ? 'ok' : `${error.code}: ${error.message}`
    }
    return found
  }
  const overRelay = await outcomes(relayed.ask)
  relayed.channel!.close()
  const opened = await t.openDirect()
  const before = t.direct.channels[0]!.frames.length
  const overDirect = await outcomes(opened.ask)
  expect(t.route()).toBe('peer')
  expect(t.direct.channels[0]!.frames.length).toBeGreaterThan(before + 2 * calls.length)
  expect(overDirect).toEqual(overRelay)
  expect(Object.keys(overDirect).filter((method) => overDirect[method] === 'ok')).toEqual([
    'google.status'
  ])
})

it('loses, repeats and reorders nothing while the route changes under it', async () => {
  const t = await setUp()
  const opened = await t.open()
  const tags: string[] = []
  const say = () => {
    const tag = `t${tags.length}`
    tags.push(tag)
    expect(opened.channel!.sendText(count(tag))).toBe(true)
  }
  for (let round = 0; round < 3; round++) {
    let at = 0
    await until(
      () => {
        if (performance.now() - at > 20) {
          at = performance.now()
          say()
        }
        return t.route() === 'peer'
      },
      20,
      30_000
    )
    for (let i = 0; i < 20; i++) {
      say()
    }
    t.direct.cut()
    for (let i = 0; i < 20; i++) {
      say()
    }
    await until(() => t.route() === 'relay', 5)
  }
  await until(() => opened.answers().length >= tags.length)
  expect(t.ran).toEqual(tags)
  expect(opened.answers().map((text) => JSON.parse(text).id)).toEqual(tags)
  expect(opened.closed()).toBeNull()
})

type SetUp = Awaited<ReturnType<typeof setUp>>
type Opened = Awaited<ReturnType<SetUp['open']>>

async function measure(end: (t: SetUp, opened: Opened) => void | Promise<void>) {
  const t = await setUp()
  const opened = await t.openDirect()
  const from = performance.now()
  await end(t, opened)
  await until(() => t.direct.open() === 0, 200, 60_000)
  const took = performance.now() - from
  return { t, opened, took }
}

it('ends at once when the owner stops sharing', async () => {
  const { t, opened, took } = await measure((t) => t.host.revoke('bot', 'ann'))
  expect(took).toBeLessThan(1_000)
  await until(() => opened.closed() !== null)
  expect(t.host.openLinks()).toBe(0)
})

it('ends at once when the teammate closes it, on the relay too', async () => {
  const { t, took } = await measure((_, opened) => opened.channel!.close())
  expect(took).toBeLessThan(1_000)
  await until(() => t.host.openLinks() === 0)
})

it('returns to the relay inside 30 seconds of the cloud no longer permitting it', async () => {
  const { t, opened, took } = await measure((t) => void (t.cloud.direct = false))
  expect(took).toBeLessThan(30_000)
  expect((await opened.ask('google.status', { tag: 'after' })).ok).toBe(true)
  expect([t.route(), opened.closed(), t.host.openLinks()]).toEqual(['relay', null, 1])
})

it('ends inside 30 seconds of the owner losing the cloud, and keeps the relay link', async () => {
  const { opened, took } = await measure((t) => void (t.cloud.up = false))
  expect(took).toBeLessThan(30_000)
  expect(opened.closed()).toBeNull()
})

it('closes both routes inside 30 seconds of the teammate’s account going, until it is back', async () => {
  const { t, opened, took } = await measure((t) => void (t.cloud.guestActive = false))
  expect(took).toBeLessThan(30_000)
  await until(() => opened.closed() !== null)
  const refused = t.again()
  await refused.live
  await until(() => refused.closed() !== null, 5)
  t.cloud.guestActive = true
  const asked = t.cloud.asked
  await until(() => t.cloud.asked > asked, 200, 30_000)
  const back = t.again()
  // Moving the clock before it has signed in would time that out.
  expect(await back.live).toBe(true)
  await until(() => t.cloud.asked > asked + 1, 200, 30_000)
  expect(back.closed()).toBeNull()
})

it('closes a relay link that never went direct when the teammate’s account goes', async () => {
  const t = await setUp()
  const opened = await t.open(false)
  t.cloud.guestActive = false
  expect(await until(() => opened.closed() !== null, 200, 60_000)).toBeLessThan(30_000)
})

it('ends inside 30 seconds of the relay link going silent under it', async () => {
  const { took } = await measure((t) => t.host.cell.stallClient(60_000))
  expect(took).toBeLessThan(30_000)
})

it('answers a device a few offers at a time, and none from one that never asked to go direct', async () => {
  const t = await setUp()
  const offer = (n: number) =>
    `~${JSON.stringify({ t: 'offer', n, key: 'A'.repeat(43), sdp: 'offer 0' })}`
  t.direct.state.refused = true
  for (const [allowed, answers] of [
    [false, 0],
    [true, 4]
  ] as const) {
    const { asked } = t.cloud
    const opened = await t.open(allowed)
    await until(() => t.cloud.asked > asked, 20)
    for (let n = 100; n < 120; n++) {
      opened.channel!.sendText(offer(n))
      await opened.ask('google.status', { tag: 'x' })
    }
    expect(t.direct.state.offers).toBe(answers)
  }
})

it('signs in no other device on a channel than the one whose relay link asked for it', async () => {
  const t = await setUp()
  const waiting: { near: PeerSocket; take: (socket: PeerSocket) => void }[] = []
  const swapped: ShareDirectDial = async (...args) => {
    const near = await t.direct.dial(...args)
    return await new Promise((take) => {
      waiting.push({ near, take })
      if (waiting.length === 2) {
        const [one, other] = waiting.splice(0)
        one!.take(other!.near)
        other!.take(one!.near)
      }
    })
  }
  for (const share of [0, 1]) {
    await (await t.open(true, swapped, share)).ask('google.status', { tag: 'x' })
  }
  await until(() => t.direct.channels.length >= 2, 20, 60_000)
  await until(() => t.direct.open() === 0, 20, 60_000)
  expect(t.route()).not.toBe('peer')
})
