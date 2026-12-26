import { afterEach, expect, it, vi } from 'vitest'
import { slowLink } from './desktop-slow-link.fixture'

const mocks = vi.hoisted(() => ({ dialCandidate: vi.fn(), answerPeer: vi.fn() }))
vi.mock('./desktop-candidate-dial', () => ({ dialCandidate: mocks.dialCandidate }))
vi.mock('./desktop-path-signaling', () => ({
  pathSignaling: () => ({ close: () => {}, request: async () => {} })
}))
vi.mock('../../host/electron-peer-session', () => ({ answerPeer: mocks.answerPeer }))
let stop = () => {}
afterEach(() => {
  stop()
  vi.useRealTimers()
})

type Stream = {
  event: (n: number, pad?: string) => void
  frame: (n: number, pad?: string) => unknown
}
async function streams(latency: number) {
  const open = new Map<string, Stream>()
  const link = await slowLink(mocks, 100, 'direct', {
    latency,
    plan: ['direct'],
    runtime(request, reply, binary) {
      const { id, method } = JSON.parse(request)
      if (method !== 'subscribe') {
        return reply(JSON.stringify({ id, ok: true, result: 'done' }))
      }
      open.set(id, {
        event: (n, pad) =>
          reply(JSON.stringify({ id, ok: true, streaming: true, result: { n, pad } })),
        frame: (n, pad = '') => binary(Buffer.from(`${n} ${pad}`))
      })
    }
  })
  stop = link.stop
  async function subscribe(id: string) {
    expect(link.path.delivery.send(JSON.stringify({ id, method: 'subscribe' }))).toBe(true)
    await vi.advanceTimersByTimeAsync(2 * latency + 50)
    return open.get(id)!
  }
  const events = (id: string) =>
    link.received
      .filter((text) => text.startsWith('{'))
      .map((text) => JSON.parse(text))
      .filter((message) => message.id === id)
  return { ...link, subscribe, events }
}

it.each([
  ['100 events a second through a 3 second stall', 'event', 100, 15, 3000],
  ['200 events a second over a 200 ms round trip', 'event', 200, 100, 0],
  ['300 events at once', 'event', Infinity, 15, 0],
  ['200 frames a second through a 1.5 second stall', 'frame', 200, 15, 1500],
  ['200 frames a second over a 250 ms round trip', 'frame', 200, 125, 0]
] as const)('delivers %s', async (_, kind, rate, latency, stall) => {
  const { subscribe, received, ended, down } = await streams(latency)
  const stream = await subscribe('events')
  if (stall) {
    down.stall(stall)
  }
  const count = rate === Infinity ? 300 : rate * 6
  for (let n = 1; n <= count; n++) {
    expect(stream[kind](n)).not.toBe(false)
    if (rate !== Infinity) {
      await vi.advanceTimersByTimeAsync(1000 / rate)
    }
  }
  await vi.advanceTimersByTimeAsync(2000)
  const numbers = received.map((text) =>
    kind === 'event' ? JSON.parse(text).result.n : Number(text.split(' ')[0])
  )
  expect(numbers).toEqual(Array.from({ length: count }, (_, i) => i + 1))
  expect(ended).toEqual([])
})

it('ends only the stream that overflows and still answers requests', async () => {
  const { path, subscribe, events, received, ended, down } = await streams(15)
  const text = await subscribe('text')
  const terminal = await subscribe('terminal')
  const quiet = await subscribe('quiet')
  down.stall(4000)
  const pad = 'x'.repeat(4096)
  for (let n = 1; n <= 3000; n++) {
    text.event(n, pad)
  }
  expect(terminal.frame(1, pad)).toBe(false)
  for (let n = 0; n < 200; n++) {
    path.delivery.send(JSON.stringify({ id: `call-${n}`, method: 'read' }))
  }
  await vi.advanceTimersByTimeAsync(12000)
  for (let n = 0; n < 200; n++) {
    expect(events(`call-${n}`)).toEqual([{ id: `call-${n}`, ok: true, result: 'done' }])
  }
  const seen = events('text')
  const last = seen.pop()
  expect(last).toMatchObject({ ok: false, error: { code: 'delivery_unknown' } })
  expect(seen.map((message) => message.result.n)).toEqual(seen.map((_, i) => i + 1))
  expect(events('terminal')).toMatchObject([{ ok: false, error: { code: 'delivery_unknown' } }])
  text.event(1)
  expect(terminal.frame(2)).toBe(false)
  quiet.event(1)
  await vi.advanceTimersByTimeAsync(200)
  expect(events('text')).toHaveLength(seen.length + 1)
  expect(received.filter((message) => !message.startsWith('{'))).toEqual([])
  expect(events('quiet')).toHaveLength(1)
  expect(ended).toEqual([])
})
