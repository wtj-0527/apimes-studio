// A teammate's connection on a direct route, end to end: the real host and client, with a stand-in
// relay cell, cloud and direct channel. It must never do, lose or repeat what the relay would not,
// and must end inside 30 seconds of whatever let it exist.
import { setTimeout as realPause } from 'node:timers/promises'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { DesktopRoute } from '#shared/apimes/desktop-remote'
import { DirectPlaces } from '#shared/apimes/link-path/direct-places'
import { SharePath } from '#shared/apimes/link-path/share-path'
import type { ShareDirectDial, ShareTestLink } from '#shared/apimes/link-path/share-path-client'
import { SHARE_SCOPED } from '#shared/bots/sharing/bot-share-rpc-methods'
import { desktopLinks } from '../../../apimes/desktop-remote/desktop-links'
import { DesktopMeasurement } from '../../../apimes/desktop-remote/desktop-measurement'
import { sharedHostDirect } from '../../../bots/shared-with-me/shared-host-routes'
import type { ConnectorCloud } from '../../../connector-cloud/connector-cloud'
import type { PeerSocket } from '#shared/apimes/p2p/peer-socket'
import { withTeamSharingOn } from '../../../bots/team-share/team-sharing-switch.test-fixture'
import { defineMethod } from '../core'
import { EAGER_RPC_METHODS } from '../methods/eager-rpc-method-registry'
import { PAIRING_METHODS } from '../methods/pairing/pairing'
import { directChannels } from '../testing/direct-channels.test-fixtures'
import { startShareHostBehindCappedCell } from '../testing/share-host-behind-capped-cell.test-fixtures'
import { teammateDesktop } from '../testing/teammate-desktop.test-fixtures'
import { refillingAllowance, takeBoth } from './refilling-allowance'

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
      // The relay here is a real socket: a clock that runs far ahead of it looks like a dead link.
      await realPause(2)
    }
    await new Promise((resolve) => setImmediate(resolve))
  }
  return performance.now() - from
}

// What was used up outlasts a test here, and each one's clock starts over.
let hours = 0
const restSpeedTests = () => vi.advanceTimersByTimeAsync((hours += 4) * 3_600_000)

const ENVIRONMENT = 'shared-bot-speed'

async function setUp(bots = ['bot', 'other'], places?: DirectPlaces) {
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
    bots,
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
  vi.spyOn(host.runtime.parts.bots, 'getConnectorCloud').mockReturnValue({
    call
  } as unknown as ConnectorCloud)
  const direct = directChannels()
  const app = sharedHostDirect(ENVIRONMENT)!
  const routes = new Map<number, DesktopRoute | undefined>()
  const answers: string[] = []
  let tests: ShareTestLink | undefined
  const teammate = (allowed: boolean, dial = direct.dial, share = allowed ? 0 : 1) =>
    teammateDesktop(
      host,
      cleanups,
      allowed
        ? {
            dial,
            places,
            onRoute: (next) => {
              routes.set(share, next)
              app.onRoute!(next)
            },
            onDialed: () => app.onDialed!(),
            onTests: (link) => {
              tests = link
              const receive = app.onTests!(link)
              return (answer) => {
                answers.push(answer)
                receive(answer)
              }
            }
          }
        : undefined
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
    await until(() => routes.get(0) === 'peer', 20)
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
    answers,
    tests: () => tests,
    route: (share = 0) => routes.get(share)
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

it('gives one teammate 3 of the direct places, and the next one when it is given back', async () => {
  const t = await setUp(['a', 'b', 'c', 'd'])
  const links: Opened[] = []
  for (const share of [0, 1, 2, 3]) {
    links.push(await t.open(true, undefined, share))
    await links[share]!.ask('google.status', { tag: 'x' })
    if (share < 3) {
      await until(() => t.route(share) === 'peer', 20, 20_000)
    }
  }
  const { asked } = t.cloud
  await until(() => t.cloud.asked > asked + 1, 200, 30_000)
  expect([t.direct.open(), t.route(3) ?? 'relay']).toEqual([3, 'relay'])
  await links[3]!.ask('google.status', { tag: 'x' })
  links[0]!.channel!.close()
  await until(() => t.route(3) === 'peer', 20, 60_000)
  expect(links[3]!.closed()).toBeNull()
})

it('tries again when a try failed while the relay was silent, though the share stays in use', async () => {
  const t = await setUp()
  let dials = 0
  const first = Promise.withResolvers<never>()
  const opened = await t.open(true, (...args) =>
    ++dials > 1 ? t.direct.dial(...args) : first.promise
  )
  await opened.ask('google.status', { tag: 'first' })
  await until(() => dials === 1, 20)
  await vi.advanceTimersByTimeAsync(22_000)
  first.reject(new Error('closed'))
  await vi.advanceTimersByTimeAsync(2_000)
  await opened.ask('google.status', { tag: 'again' })
  await until(() => t.route() === 'peer', 20, 20_000)
})

it('opens no more direct routes than this device has places, and the next once one is free', async () => {
  const t = await setUp(undefined, new DirectPlaces(1))
  const first = await t.openDirect()
  const next = await t.open(true, undefined, 1)
  await next.ask('google.status', { tag: 'x' })
  await until(() => t.cloud.asked > 3, 200, 60_000)
  expect([t.direct.state.offers, t.route(1) ?? 'relay']).toEqual([1, 'relay'])
  await next.ask('google.status', { tag: 'x' })
  first.channel!.close()
  await until(() => t.route(1) === 'peer', 20, 20_000)
})

it('returns to the relay at once when the owner turns direct routes off, and back', async () => {
  let allows = true
  desktopLinks.allowsPeer = () => allows
  cleanups.push(() => void delete desktopLinks.allowsPeer)
  const turn = (next: boolean) => {
    allows = next
    desktopLinks.peerSwitched.forEach((switched) => switched())
  }
  const { t, opened, took } = await measure(() => turn(false))
  expect(took).toBeLessThan(1_000)
  const { offers } = t.direct.state
  await until(() => t.cloud.asked > 4, 200, 90_000)
  expect((await opened.ask('google.status', { tag: 'x' })).ok).toBe(true)
  expect([t.direct.state.offers, opened.closed()]).toEqual([offers, null])
  turn(true)
  await until(() => t.route() === 'peer', 20, 60_000)
})

it('asks the cloud less often about a teammate that could never go direct', async () => {
  const t = await setUp()
  await t.open(false)
  await until(() => t.cloud.asked > 0, 20)
  const { asked } = t.cloud
  await vi.advanceTimersByTimeAsync(100_000)
  expect(t.cloud.asked - asked).toBeLessThanOrEqual(7)
})

it('measures both routes for a teammate, a few times, and serves nothing but filler', async () => {
  await restSpeedTests()
  const t = await setUp()
  const opened = await t.openDirect()
  const ran = t.ran.length
  const measurement = new DesktopMeasurement()
  const test = (route: 'peer' | 'relay') =>
    measurement.run(desktopLinks.sharedHost!('speed'), route, 'token')
  const measured = { ms: expect.any(Number), mbps: expect.any(Number) }
  expect(await test('relay')).toEqual(measured)
  expect(await test('peer')).toEqual(measured)
  // The test's channel is gone and the link's own one stays.
  await until(() => t.direct.open() === 1)
  expect([t.route(), t.ran.length]).toEqual(['peer', ran])

  // Six tests, then none until one is given back, on a new connection too.
  for (let n = 0; n < 4; n++) {
    expect(await test('relay')).toEqual(measured)
  }
  expect(await test('relay')).toBe('busy')
  opened.channel!.close()
  const again = t.again()
  expect(await again.live).toBe(true)
  await until(() => desktopLinks.sharedHost!('speed')?.probe !== undefined)
  expect(await test('relay')).toBe('busy')
})

it('gives a teammate no channel for a speed test while direct routes are not permitted', async () => {
  await restSpeedTests()
  const t = await setUp()
  t.cloud.direct = false
  await t.open()
  await until(() => t.tests() !== undefined)
  const { offers } = t.direct.state
  t.tests()!.send(JSON.stringify({ id: 'a', offer: 'offer 0' }))
  await until(() => t.answers.length > 0)
  expect([t.answers, t.direct.state.offers]).toEqual([['a:'], offers])
})

/** One `ask` at a time, until each is answered or the host stays silent. */
async function askTests(t: SetUp, asks: object[]): Promise<string[]> {
  const from = t.answers.length
  for (const ask of asks) {
    const before = t.answers.length
    t.tests()!.send(JSON.stringify(ask))
    for (let turn = 0; turn < 40 && t.answers.length === before; turn++) {
      await realPause(1)
    }
  }
  return t.answers.slice(from)
}

it('bounds everything one test can make the owner send, and what it says when it refuses', async () => {
  await restSpeedTests()
  const t = await setUp()
  await t.open()
  await until(() => t.tests() !== undefined)
  const large = Array.from({ length: 66 }, () => ({ id: 'large', large: true }))
  const small = Array.from({ length: 18 }, () => ({ id: 'small' }))
  const sizes = (answers: string[]) =>
    answers.map((answer) => answer.slice(answer.indexOf(':') + 1).length)
  expect(sizes(await askTests(t, large)).filter((size) => size > 4)).toHaveLength(64)
  expect(sizes(await askTests(t, small)).filter((size) => size === 1)).toHaveLength(16)
  // One route a test, so never both allowances.
  const both = await askTests(t, [{ id: 'both' }, { id: 'both', offer: 'offer 0' }])
  expect(both).toEqual(['both:x', 'both:busy'])
  await askTests(
    t,
    ['d', 'e', 'f'].map((id) => ({ id }))
  )
  const refused = Array.from({ length: 24 }, (_, n) => ({ id: `more-${n}` }))
  expect((await askTests(t, refused)).length).toBeLessThanOrEqual(20)
  // Not a name that grows when it is written down.
  expect(await askTests(t, [{ id: '\u0001'.repeat(64) }])).toEqual([])
})

it('refuses a test whose size is not a plain yes or no, so none is counted as smaller than it is', async () => {
  await restSpeedTests()
  const t = await setUp()
  await t.open()
  await until(() => t.tests() !== undefined)
  const odd = [1, 'true', {}, [], 0, null].map((large) => ({ id: 'odd', large }))
  expect(await askTests(t, odd)).toEqual([])
  expect(await askTests(t, [{ id: 'odd', large: false }])).toEqual(['odd:x'])
})

it('takes none of a teammate’s own tests while everyone’s are used up', async () => {
  await restSpeedTests()
  const both = refillingAllowance(2, 60_000)
  const own = refillingAllowance(1, 600_000)
  expect([takeBoth(own, 'bob', both), takeBoth(own, 'cid', both)]).toEqual([true, true])
  expect(takeBoth(own, 'ann', both)).toBe(false)
  await vi.advanceTimersByTimeAsync(60_000)
  expect(takeBoth(own, 'ann', both)).toBe(true)
  // Nor any of everyone's once their own are used up.
  await vi.advanceTimersByTimeAsync(60_000)
  expect([takeBoth(own, 'ann', both), takeBoth(own, 'dan', both)]).toEqual([false, true])
})

it('bounds what a test reads on its own channel', async () => {
  await restSpeedTests()
  const t = await setUp()
  await t.open()
  await until(() => t.tests() !== undefined)
  const read = async (id: string, word: string) => {
    let got = 0
    const socket = await t.direct.dial(
      async (offer) => {
        await askTests(t, [{ id, offer }])
        return ''
      },
      new AbortController().signal,
      () => {}
    )
    socket.onmessage = () => void got++
    for (let n = 0; n < 1_100 && socket.readyState === 1; n++) {
      socket.send(word)
      if (n % 64 === 0) {
        await realPause(1)
      }
    }
    await until(() => socket.readyState === 3)
    return got
  }
  expect([await read('reads', 'read'), await read('pings', 'ping')]).toEqual([1024, 16])
})

/** Two of this account's links to one owner: `first` holds the one place, `next` says whether it is free. */
async function twoTesters() {
  await restSpeedTests()
  const t = await setUp()
  const holding = await t.open()
  await until(() => t.tests() !== undefined)
  const first = t.tests()!
  await t.open(true, undefined, 1)
  await until(() => t.tests() !== first)
  const second = t.tests()!
  const ask = async (link: ShareTestLink, request: object) => {
    const from = t.answers.length
    link.send(JSON.stringify(request))
    await until(() => t.answers.length > from)
    return t.answers.at(-1)
  }
  let tries = 0
  return {
    t,
    holding,
    ask: (request: object) => ask(first, request),
    holdPeer: (id: string) =>
      t.direct.dial(
        async (offer) => (await ask(first, { id, offer })) ?? '',
        new AbortController().signal,
        () => {}
      ),
    next: async () => {
      const id = `next-${++tries}`
      const answer = await ask(second, { id })
      second.send(JSON.stringify({ id, stop: true }))
      await realPause(20)
      return answer === `${id}:x`
    }
  }
}

it('frees the one place at once after a test that failed, closed or lost its link without a word', async () => {
  const { t, holding, ask, holdPeer, next } = await twoTesters()
  t.direct.state.refused = true
  await ask({ id: 'refused', offer: 'offer 0' })
  expect(await next()).toBe(true)
  t.direct.state.refused = false

  const socket = await holdPeer('closed')
  expect(await next()).toBe(false)
  socket.close()
  await realPause(20)
  expect(await next()).toBe(true)

  await ask({ id: 'lost' })
  expect(await next()).toBe(false)
  holding.channel!.close()
  await until(() => t.host.openLinks() === 1)
  expect(await next()).toBe(true)
})

it('frees the one place when a test runs too long, and when direct routes are withdrawn', async () => {
  const { t, ask, holdPeer, next } = await twoTesters()
  await ask({ id: 'idle' })
  await vi.advanceTimersByTimeAsync(24_000)
  expect(await next()).toBe(false)
  await vi.advanceTimersByTimeAsync(1_500)
  expect(await next()).toBe(true)

  const socket = await holdPeer('held')
  t.cloud.direct = false
  // Before the test's own time is up.
  expect(await until(() => socket.readyState === 3, 200, 24_000)).toBeLessThan(24_000)
  expect(await next()).toBe(true)
})

it('never says the other computer needs an update only because it has not said it takes speed tests', async () => {
  const control = SharePath.prototype.control
  vi.spyOn(SharePath.prototype, 'control').mockImplementation(function (this: SharePath, message) {
    return message.t === 'tests' ? true : control.call(this, message)
  })
  cleanups.push(() => void vi.restoreAllMocks())
  const t = await setUp()
  const opened = await t.open()
  const measurement = new DesktopMeasurement()
  const test = () => measurement.run(desktopLinks.sharedHost!('speed'), 'relay', 'token')
  expect(await test()).toBe('busy')
  await opened.ask('google.status', { tag: 'x' })
  await vi.advanceTimersByTimeAsync(6_000)
  expect(await test()).toBe('busy')
  opened.channel!.close()
  expect(await test()).toBe('failed')
})

it('never asks for an update where one link carries every share', async () => {
  const t = await setUp()
  await t.open(false)
  expect(desktopLinks.sharedHost!('speed')).toBeUndefined()
})
