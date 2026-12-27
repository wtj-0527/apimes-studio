// @orca-isolated-worker
// Guards against a stale or unproven connection ending or keeping out the one in use.
import type { ServerResponse } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import { expect, it, vi, type TestContext } from 'vitest'
import type { WebSocket } from 'ws'
import { RelayAccountMeter } from '../accounts/relay-account-meter.js'
import { credentials, relayFixture, signingKeys } from './desktop-relay.test-support.js'

type Side = 'host' | 'device'
const other = (side: Side): Side => (side === 'host' ? 'device' : 'host')
const consumed = (res: ServerResponse) => res.end(JSON.stringify({ serverNow: Date.now() }))

async function relay({ onTestFinished }: TestContext) {
  const keys = signingKeys()
  const owner = await credentials(keys)
  const spent = new Set<string>()
  const held: ServerResponse[] = []
  const state = { hold: false }
  const meter = new RelayAccountMeter()
  meter.apply({ maxDesktopLinksPerAccount: 1, maxPairedPhonesPerAccount: 3, blocked: [] })
  const fixture = await relayFixture(
    owner,
    async (req, res) => {
      let body = ''
      for await (const data of req) {
        body += data
      }
      if (req.url !== '/desktop-consume') {
        return
      }
      const { ticket } = JSON.parse(body)
      if (spent.has(ticket)) {
        return res.writeHead(409).end(JSON.stringify({ error: 'conflict' }))
      }
      spent.add(ticket)
      return state.hold ? held.push(res) : consumed(res)
    },
    meter
  )
  onTestFinished(fixture.close)
  function observe(ws: WebSocket) {
    const messages: { type: string; nonce: string }[] = []
    const data: string[] = []
    const link = { ws, messages, data, code: 0 }
    ws.on('error', () => {})
    ws.on('close', (code) => {
      link.code = code
    })
    ws.on('message', (raw, binary) => {
      if (binary) {
        link.data.push(String(raw))
      } else {
        link.messages.push(JSON.parse(String(raw)))
      }
    })
    return link
  }
  type Link = ReturnType<typeof observe>
  const has = (link: Link, type: string) => link.messages.some((message) => message.type === type)
  const until = (check: () => void) => vi.waitFor(check, { timeout: 5000, interval: 5 })
  async function start(
    side: Side,
    { legacy = false, ticket = '', as = owner, prove = side === 'host' } = {}
  ) {
    const token = ticket || (await as.ticket(side))
    const sign: typeof owner.proof = (value, nonce) =>
      as.proof(value, nonce, side === 'host' ? as.host : as.device)
    return observe((await fixture.open(token, prove, sign, legacy)).ws)
  }
  async function join(side: Side, legacy = false) {
    const link = await start(side, { legacy })
    await until(() => expect(has(link, 'leased')).toBe(true))
    return link
  }
  async function pair(legacy = false) {
    const links = { host: await join('host', legacy), device: await join('device', legacy) }
    await until(() => expect(has(links.host, 'ready') && has(links.device, 'ready')).toBe(true))
    return links
  }
  async function passes(from: Link, to: Link) {
    const text = `\u0001${to.data.length}`
    from.ws.send(Buffer.from(text))
    await until(() => expect(to.data.at(-1)).toBe(text))
  }
  return { ...fixture, keys, owner, held, state, start, join, pair, passes, until, has }
}

it.concurrent.for<[Side, boolean]>([
  ['device', false],
  ['host', false],
  ['device', true],
  ['host', true]
])(
  'replaces an unresponsive %s (without request ids: %s)',
  { timeout: 15000 },
  async ([side, legacy], context) => {
    const { relay: server, connections, join, pair, passes, until, has } = await relay(context)
    const old = await pair(legacy)
    old[side].ws.pause()
    const next = await join(side, legacy)
    await until(() => expect(old[other(side)].code).toBe(4001))
    const peer = await join(other(side), legacy)
    await until(() => expect(has(next, 'ready') && has(peer, 'ready')).toBe(true))
    await until(() => expect(connections()).toBe(2))
    expect(server.take().counts).toEqual(new Map([['1', 1]]))
    old[side].ws.resume()
    await until(() => expect(old[side].code).toBe(4003))
    await passes(next, peer)
    await passes(peer, next)
    expect(server.take().counts).toEqual(new Map([['1', 1]]))
  }
)

it.concurrent(
  'keeps the new connection when the old one closes or answers late',
  { timeout: 15000 },
  async (context) => {
    const { owner, held, state, join, pair, passes, until, has } = await relay(context)
    let { host, device } = await pair()
    await delay(1600)
    state.hold = true
    const { nonce } = device.messages.find(({ type }) => type === 'leased')!
    const renewal = owner.proof(await owner.ticket('device'), nonce)
    device.ws.send(JSON.stringify({ ...renewal, requestId: nonce }))
    await until(() => expect(held).toHaveLength(1))
    state.hold = false
    for (const wait of [0, 3, undefined]) {
      const old = device
      const joining = join('device')
      // The last round closes the old connection only once the new one is in use.
      await (wait === undefined ? joining : delay(wait))
      old.ws.send(Buffer.from('\u0001late'))
      old.ws.terminate()
      device = await joining
      held.splice(0).forEach(consumed)
      await until(() => expect(host.code).toBe(4001))
      host = await join('host')
      await until(() => expect(has(device, 'ready') && has(host, 'ready')).toBe(true))
      await delay(600)
      await passes(device, host)
      expect(host.data).not.toContain('\u0001late')
    }
  }
)

it.concurrent(
  'keeps the connection in use when another one is not accepted',
  { timeout: 15000 },
  async (context) => {
    const { keys, owner, start, pair, passes, until, has } = await relay(context)
    const { host, device } = await pair()
    const stranger = await credentials(keys)
    const spent = await owner.ticket('device')
    const unproven = await start('host', { prove: false })
    await until(() => expect(has(unproven, 'host-challenge')).toBe(true))
    unproven.ws.send(JSON.stringify({ proof: Buffer.alloc(32).toString('base64') }))
    const refused = [
      unproven,
      await start('device', { as: { ...owner, device: stranger.device } }),
      await start('host', { as: { ...owner, host: stranger.host }, prove: false }),
      await start('device', { ticket: await owner.ticket('device', '2') }),
      await start('device', { ticket: await owner.ticket('host') })
    ]
    for (const link of refused) {
      await until(() => expect(link.code).toBe(1006))
    }
    const separate = await start('device', { as: stranger })
    await until(() => expect(separate.code).toBe(4005))
    await passes(device, host)
    const next = await start('device', { ticket: spent })
    await until(() => expect(host.code).toBe(4001))
    const replay = await start('device', { ticket: spent })
    await until(() => expect(replay.code).toBe(1006))
    expect(next.code).toBe(0)
  }
)

it.concurrent(
  'keeps the latest connection when checks finish out of order',
  { timeout: 15000 },
  async (context) => {
    const { held, state, start, pair, join, until } = await relay(context)
    await pair()
    state.hold = true
    const earlier = await start('device')
    await until(() => expect(held).toHaveLength(1))
    state.hold = false
    const latest = await join('device')
    held.forEach(consumed)
    await until(() => expect(earlier.code).toBe(1006))
    expect(latest.code).toBe(0)
  }
)

it.concurrent(
  'stops both ends from replacing each other without end',
  { timeout: 15000 },
  async (context) => {
    const { start, pair, passes, join, until, has } = await relay(context)
    const links = await pair()
    for (let i = 0; i < 6; i++) {
      const side = i % 2 ? 'host' : 'device'
      links[side] = await join(side)
      links[other(side)] = await join(other(side))
      await until(() => expect(has(links.host, 'ready') && has(links.device, 'ready')).toBe(true))
    }
    for (const side of ['host', 'device'] as const) {
      const refused = await start(side)
      await until(() => expect(refused.code).toBe(1006))
    }
    await passes(links.device, links.host)
  }
)
