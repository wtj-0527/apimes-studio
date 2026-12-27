// @orca-isolated-worker
// Guards against tickets, keys or accounts reaching the log, and against a log flood.
import { once } from 'node:events'
import type { ServerResponse } from 'node:http'
import { afterEach, expect, it, vi, type TestContext } from 'vitest'
import type { WebSocket } from 'ws'
import { DesktopLog } from './desktop-log.js'
import { credentials, relayFixture } from './desktop-relay.test-support.js'
import { reply, type Reply } from './desktop-renewal.test-support.js'

type Line = Record<string, unknown>
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})
function capture() {
  const lines: string[] = []
  vi.spyOn(console, 'warn').mockImplementation((line) => void lines.push(String(line)))
  const find = (event: string) =>
    lines
      .map((line) => JSON.parse(line) as Line)
      .filter((line) => line.event === `apimes_relay_desktop_${event}`)
  return { lines, find }
}
async function relay({ onTestFinished }: TestContext, life = '30s') {
  const owner = await credentials()
  const faults: Reply[] = []
  const tickets: string[] = []
  const fixture = await relayFixture(owner, async (req, res: ServerResponse) => {
    let body = ''
    for await (const data of req) {
      body += data
    }
    if (req.url === '/desktop-consume') {
      const fault = faults.shift()
      if (fault) {
        return fault(res, () => {})
      }
      res.end(JSON.stringify({ serverNow: Date.now() }))
    }
  })
  onTestFinished(fixture.close)
  async function start(side: 'host' | 'device') {
    const ticket = await owner.ticket(side, '4815162342', life)
    tickets.push(ticket)
    return (await fixture.open(ticket, side === 'host')).ws
  }
  async function join(side: 'host' | 'device') {
    const ws = await start(side)
    const [raw] = await once(ws, 'message')
    return { ws, nonce: JSON.parse(String(raw)).nonce as string }
  }
  async function renew({ ws, nonce }: { ws: WebSocket; nonce: string }) {
    await new Promise((resolve) => setTimeout(resolve, 1600))
    const ticket = await owner.ticket('device', '4815162342')
    tickets.push(ticket)
    ws.send(JSON.stringify({ ...owner.proof(ticket, nonce), requestId: nonce }))
  }
  function secrets() {
    const { claims, host, device, box } = owner
    const keys = [host, device, box].flatMap(({ publicKey }) => [
      Buffer.from(publicKey).toString('base64'),
      Buffer.from(publicKey).toString('base64url')
    ])
    const ids = [claims.grantId, claims.hostId, claims.deviceId, claims.hostKeyHash]
    const parts = tickets.flatMap((ticket) => ticket.split('.'))
    return [...parts, ...keys, ...ids, claims.hostPublicKeyHash, '4815162342', '127.0.0.1']
  }
  return { ...fixture, start, join, renew, faults, secrets }
}
const settled = (check: () => void) => vi.waitFor(check, { timeout: 8000, interval: 10 })

it('says which end closed first and what followed, without naming anyone', async (context) => {
  const { lines, find } = capture()
  const { join, secrets } = await relay(context)
  await join('host')
  const device = await join('device')
  device.ws.close(4321)
  await settled(() => expect(find('ended')).toHaveLength(2))
  const [host, own] = find('ended')
  const common = {
    at: expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/),
    event: 'apimes_relay_desktop_ended',
    stage: 'linked',
    link: expect.stringMatching(/^[\da-f]{8}$/),
    first: 'device',
    durationMs: expect.any(Number),
    resumable: true,
    purpose: 'desktop',
    cellId: 'cell-test'
  }
  expect(own).toEqual({ ...common, side: 'device', code: 4321, reason: 'client_closed' })
  expect(host).toEqual({ ...common, side: 'host', code: 4001, reason: 'peer_ended' })
  expect(own!.link).toBe(host!.link)
  for (const secret of secrets()) {
    expect(lines.join('\n')).not.toContain(secret)
  }
})

it('tells a replacement and a relay stop apart', async (context) => {
  const { find } = capture()
  const { join, relay: server } = await relay(context)
  await join('host')
  await join('device')
  await join('device')
  await settled(() => expect(find('ended')).toHaveLength(2))
  expect(find('ended')).toMatchObject([
    { side: 'host', first: 'device', code: 4001, reason: 'peer_ended' },
    { side: 'device', first: 'device', code: 4003, reason: 'replaced' }
  ])
  server.stop()
  await settled(() => expect(find('ended')).toHaveLength(3))
  expect(find('ended')[2]).toMatchObject({ side: 'device', first: 'relay', reason: 'shutdown' })
  expect(find('ended')[2]!.link).not.toBe(find('ended')[0]!.link)
})

it('tells a refused ticket from an unfinished check', { timeout: 15000 }, async (context) => {
  const { lines, find } = capture()
  const { start, join, renew, faults, secrets } = await relay(context)
  const text = 'user@example.com at 203.0.113.9'
  const device = await join('device')
  faults.push(reply(502, text), reply(403, 'forbidden'))
  await renew(device)
  await settled(() => expect(find('ended')).toHaveLength(1))
  const renewal = { side: 'device', stage: 'renewal', link: find('ended')[0]!.link }
  expect(find('check_failed')).toMatchObject([
    { ...renewal, outcome: 'temporary', cause: 'other', status: 502 },
    { ...renewal, outcome: 'refused', cause: 'forbidden', status: 403 }
  ])
  expect(find('ended')).toMatchObject([{ stage: 'linked', reason: 'ticket_refused', status: 403 }])
  faults.push((res) => res.destroy())
  await start('device')
  await settled(() => expect(find('ended')).toHaveLength(2))
  expect(find('check_failed')[2]).toMatchObject({
    stage: 'login',
    outcome: 'temporary',
    cause: 'network',
    status: null
  })
  expect(find('ended')[1]).toMatchObject({
    stage: 'login',
    first: 'relay',
    reason: 'ticket_unavailable',
    status: null
  })
  for (const secret of [...secrets(), 'user@example.com', '203.0.113.9']) {
    expect(lines.join('\n')).not.toContain(secret)
  }
})

it('tells an elapsed lease from checks that kept failing', { timeout: 15000 }, async (context) => {
  const { find } = capture()
  const { join, renew, faults } = await relay(context, '3s')
  await join('device')
  await settled(() => expect(find('ended')).toHaveLength(1))
  expect(find('ended')[0]).toMatchObject({ code: 4006, reason: 'lease_expired', first: 'device' })
  const again = await join('device')
  faults.push(...Array.from({ length: 50 }, () => reply(502)))
  await renew(again)
  await settled(() => expect(find('ended')).toHaveLength(2))
  expect(find('ended')[1]).toMatchObject({ code: 4006, reason: 'ticket_unavailable', status: 502 })
})

it('writes two lines a minute for a pairing that keeps reconnecting', () => {
  vi.useFakeTimers()
  const { find } = capture()
  const log = new DesktopLog('cell-test')
  const end = (link: string, pairing: string) =>
    log.ended(
      {
        stage: 'linked',
        link,
        side: 'host',
        first: 'host',
        code: 1006,
        reason: 'client_closed',
        durationMs: 1,
        resumable: false
      },
      pairing
    )
  for (let i = 0; i < 100; i++) {
    end(`link${i}`, 'one')
  }
  end('other', 'two')
  expect(find('ended').map(({ link }) => link)).toEqual(['link0', 'other'])
  vi.advanceTimersByTime(60_000)
  expect(find('ended')).toHaveLength(3)
  expect(find('ended')[2]).toMatchObject({ link: 'link99', suppressed: 99 })
})
