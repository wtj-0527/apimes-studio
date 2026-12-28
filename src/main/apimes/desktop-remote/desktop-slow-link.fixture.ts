import { DesktopLinkLog } from './desktop-link-log'
import { expect, vi, type Mock } from 'vitest'
import type { DesktopRoute } from '../../../shared/apimes/desktop-remote'
import { clientPath } from './desktop-client-path'
import { hostPath } from './desktop-host-path'
import { resumeSecret } from '#shared/apimes/link-path/desktop-path'

type Lane = {
  text: (value: string, reply: (raw: string) => void) => void
  close: () => void
}
type Binary = (bytes: Uint8Array) => unknown
type Options = {
  latency?: number
  plan?: DesktopRoute[]
  device?: { signal: AbortSignal; close: () => void }
  runtime?: (request: string, reply: (value: string) => void, binary: Binary) => void
}

// Both routes share one bottleneck, and system buffers accept everything at once.
export async function slowLink(
  { dialCandidate, answerPeer }: Record<'dialCandidate' | 'answerPeer', Mock>,
  mbps: number,
  first: DesktopRoute,
  { latency = 15, plan = ['direct', 'peer'], device, runtime }: Options = {}
) {
  vi.useFakeTimers({
    toFake: ['performance', 'Date', 'setTimeout', 'clearTimeout', 'setImmediate', 'clearImmediate']
  })
  const lifetime = new AbortController()
  const session = { id: 'session', secret: resumeSecret() }
  const state = { deaf: '' }
  const typed: number[] = []
  const switches: DesktopRoute[] = []
  const results = new Map<string, number>()
  const received: string[] = []
  function direction() {
    let busy = 0
    let held: (() => void)[] | undefined
    function send(text: string, deliver: () => void) {
      const now = performance.now()
      busy = Math.max(busy, now) + (text.length * 1.34 * 8) / (mbps * 1000)
      setTimeout(() => (held ? held.push(deliver) : deliver()), busy + latency - now)
    }
    send.stall = (ms: number) => {
      held ??= []
      setTimeout(() => {
        const ready = held ?? []
        held = undefined
        for (const deliver of ready) {
          deliver()
        }
      }, ms)
    }
    return send
  }
  const up = direction()
  const down = direction()
  const ended: string[] = []
  const control = (side: 'host' | 'device') => ({
    log: new DesktopLinkLog(side),
    grant: { grantId: 'grant' },
    signal: lifetime.signal,
    online: true,
    paired: true,
    pairEpoch: 0,
    live: () => !lifetime.signal.aborted,
    close: () => ended.push(side),
    stopWith: (reason: string) => ended.push(reason),
    approved: Promise.resolve(true),
    connected: () => {},
    congested: () => false,
    full: () => false,
    mayOpen: () => true,
    bindPeer: () => {},
    dataLane: () => lane
  })
  let lane: object
  let accept: (socket: object, context: object) => Lane
  const context = {
    activate: () => {},
    binary: () => {},
    text(body: string, reply: (value: string) => void, binary: Binary) {
      const { id, size, at } = JSON.parse(body)
      if (at) {
        typed.push(performance.now() - at)
      } else if (runtime) {
        runtime(body, reply, binary)
      } else {
        reply(JSON.stringify({ id, result: 'x'.repeat(size) }))
      }
    }
  }
  const wiring = {
    desktop: { bind: (_id: string, _signal: AbortSignal, open: typeof accept) => (accept = open) }
  }
  const hostControl = control('host')
  const hostArgs: unknown[] = [hostControl, wiring, session.id, session.secret, () => {}, () => {}]
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the fixture supplies every member hostPath reads.
  const requests = hostPath(...(hostArgs as Parameters<typeof hostPath>))
  const sockets: { close: () => void }[] = []
  function open(route: DesktopRoute) {
    const transcript = `transcript-${sockets.length}`
    const socket = {
      readyState: 1,
      bufferedAmount: 0,
      onmessage: (_event: { data: string }) => {},
      onclose: () => {},
      send: (raw: string) =>
        up(raw, () => {
          if (socket.readyState === 1 && state.deaf !== route) {
            host.text(raw, server.send)
          }
        }),
      close: () => {
        if (socket.readyState === 1) {
          socket.readyState = 3
          socket.onclose()
          host.close()
        }
      }
    }
    const server = {
      bufferedAmount: 0,
      get readyState() {
        return socket.readyState
      },
      send: (data: string) =>
        down(data, () => socket.readyState === 1 && socket.onmessage({ data })),
      close: () => socket.close()
    }
    sockets.push(socket)
    lane = server
    if (route !== 'direct') {
      answerPeer.mockImplementationOnce(async (_offer, add) => add(server))
      requests.handle({ method: route, offerSdp: 'offer' }, () => {})
    }
    const host = accept({ ws: server, transcriptHashB64: transcript }, context)
    const channel = { sealText: (v: string) => v, openText: (v: string) => v }
    return { socket, handshake: { channel, transcriptHashB64: () => transcript } }
  }
  dialCandidate.mockImplementation(async (route: DesktopRoute) => open(route))
  const initial = open(first)
  const args: unknown[] = [
    device ?? control('device'),
    { selected: initial.socket, handshake: initial.handshake, signaling: {}, route: first },
    session,
    [],
    plan,
    { authenticated: () => {} },
    {
      onAnswer() {},
      onAuthenticated() {},
      onBinary: (bytes: Uint8Array) => received.push(Buffer.from(bytes).toString()),
      onText: (text: string) => {
        received.push(text)
        results.set(JSON.parse(text).id, performance.now())
      }
    },
    (route: DesktopRoute) => switches.push(route)
  ]
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the fixture supplies every member clientPath reads.
  const path = clientPath(...(args as Parameters<typeof clientPath>))
  await vi.advanceTimersByTimeAsync(3000)
  expect(switches).toEqual([first])
  const stop = () => {
    lifetime.abort()
    device?.close()
  }
  const sever = () => sockets.forEach((socket) => socket.close())
  return {
    path,
    state,
    typed,
    switches,
    results,
    received,
    ended,
    up,
    down,
    stop,
    sever,
    hostControl
  }
}
