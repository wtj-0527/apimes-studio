import { once } from 'node:events'
import { afterEach, expect, it, vi } from 'vitest'
import { WebSocket, WebSocketServer } from 'ws'
import type { DesktopRoute } from '../../../shared/apimes/desktop-remote'
import { DesktopLinkLog } from './desktop-link-log'
import { clientPath } from './desktop-client-path'
import { hostPath } from './desktop-host-path'
import { resumeSecret } from '#shared/apimes/link-path/desktop-path'

const dialCandidate = vi.hoisted(() => vi.fn())
vi.mock('./desktop-candidate-dial', () => ({ dialCandidate }))
vi.mock('./desktop-path-signaling', () => ({
  pathSignaling: () => ({ close: () => {}, request: async () => {} })
}))
vi.mock('../../host/electron-peer-session', () => ({ answerPeer: async () => null }))
const cleanup: (() => void)[] = []
afterEach(() => {
  for (const stop of cleanup.splice(0)) {
    stop()
  }
})

type Lane = {
  text: (value: string, reply: (raw: string) => void) => void
  close: () => void
}

// Both production paths over real sockets. Only encryption, signaling and authorization are absent.
async function connect() {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  await once(server, 'listening')
  const lifetime = new AbortController()
  const ended: string[] = []
  const control = (side: 'host' | 'device') => ({
    grant: { grantId: 'grant' },
    signal: lifetime.signal,
    online: true,
    paired: true,
    pairEpoch: 0,
    live: () => !lifetime.signal.aborted,
    log: new DesktopLinkLog(side),
    close: () => ended.push(side),
    stopWith: (reason: string) => ended.push(reason),
    approved: Promise.resolve(true),
    connected: () => {},
    congested: () => false,
    full: () => false,
    mayOpen: () => true
  })
  const session = { id: 'session', secret: resumeSecret() }
  const written: number[] = []
  const answered: number[] = []
  let accept: (socket: object, context: object) => Lane
  const runtime = {
    activate: () => {},
    binary: () => {},
    text: (body: string, reply: (value: string) => void) => {
      const { id, size } = JSON.parse(body)
      written.push(id)
      reply(JSON.stringify({ id, result: 'y'.repeat(size) }))
    }
  }
  const wiring = {
    desktop: { bind: (_id: string, _signal: AbortSignal, open: typeof accept) => (accept = open) }
  }
  const hostArgs: unknown[] = [
    control('host'),
    wiring,
    session.id,
    session.secret,
    () => {},
    () => {}
  ]
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the fixture supplies every member hostPath reads.
  hostPath(...(hostArgs as Parameters<typeof hostPath>))
  const { port } = Object(server.address())
  const lanes: { near: WebSocket; far: WebSocket }[] = []
  async function dial() {
    const near = new WebSocket(`ws://127.0.0.1:${port}`)
    const [[far]] = await Promise.all([once(server, 'connection'), once(near, 'open')])
    const transcriptHashB64 = `transcript-${lanes.push({ near, far })}`
    const lane = accept({ ws: far, transcriptHashB64 }, runtime)
    far.on('message', (data: Buffer) => lane.text(String(data), (raw) => far.send(raw)))
    far.on('close', lane.close)
    const channel = { sealText: (v: string) => v, openText: (v: string) => v }
    return { socket: near, handshake: { channel, transcriptHashB64: () => transcriptHashB64 } }
  }
  const first = await dial()
  dialCandidate.mockImplementation(dial)
  const clientArgs: unknown[] = [
    control('device'),
    { selected: first.socket, handshake: first.handshake, signaling: {}, route: 'direct' },
    session,
    [],
    ['direct'],
    { authenticated: () => {} },
    {
      onAnswer() {},
      onAuthenticated() {},
      onBinary() {},
      onText: (text: string) => answered.push(JSON.parse(text).id)
    },
    (_route: DesktopRoute) => {}
  ]
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the fixture supplies every member clientPath reads.
  const path = clientPath(...(clientArgs as Parameters<typeof clientPath>))
  cleanup.push(() => {
    lifetime.abort()
    for (const { near, far } of lanes) {
      near.terminate()
      far.terminate()
    }
    server.close()
  })
  await vi.waitFor(() => expect(path.active).toBeTruthy())
  return { path, lanes, written, answered, ended }
}

it.each(['near', 'far'] as const)(
  'resumes when its %s end starts closing during a transfer',
  async (end) => {
    const { path, lanes, written, answered, ended } = await connect()
    const ids: number[] = []
    for (let round = 0; round < 12; round++) {
      const count = lanes.length
      for (let i = 0; i < 4; i++) {
        ids.push(ids.length + 1)
        const body = { id: ids.length, method: 'write', size: 6e5, data: 'x'.repeat(6e5) }
        expect(path.delivery.send(JSON.stringify(body))).toBe(true)
      }
      const socket = lanes.at(-1)![end]
      let frames = 0
      const cut = 5 + round * 17
      await new Promise<void>((resolve) => {
        socket.on('message', () => {
          if (++frames === cut) {
            socket.close()
            resolve()
          }
        })
      })
      await vi.waitFor(() => expect(answered).toEqual(ids), { timeout: 8000, interval: 5 })
      expect(lanes.length).toBeGreaterThan(count)
      expect(written).toEqual(ids)
      expect(ended).toEqual([])
    }
  }
)

it('still ends the session when the peer breaks the protocol', async () => {
  const { path, lanes, ended } = await connect()
  path.delivery.send(JSON.stringify({ id: 1, method: 'write', size: 1 }))
  await vi.waitFor(() => expect(path.delivery.confirmed).toBe(1))
  const broken = new Error('ledger')
  vi.spyOn(lanes[0]!.near, 'send').mockImplementation(() => {
    throw broken
  })
  path.delivery.send(JSON.stringify({ id: 2, method: 'write', size: 1 }))
  expect(ended).toEqual(['delivery_failed'])
})
