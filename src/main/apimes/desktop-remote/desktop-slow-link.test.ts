import { afterEach, expect, it, vi } from 'vitest'
import type { DesktopRoute } from '../../../shared/apimes/desktop-remote'
import { slowLink as connect } from './desktop-slow-link.fixture'

const mocks = vi.hoisted(() => ({ dialCandidate: vi.fn(), answerPeer: vi.fn() }))
vi.mock('./desktop-candidate-dial', () => ({ dialCandidate: mocks.dialCandidate }))
vi.mock('./desktop-path-signaling', () => ({
  pathSignaling: () => ({ close: () => {}, request: async () => {} })
}))
vi.mock('node:timers/promises', () => ({
  // ast-grep-ignore: test-no-real-time-wait -- this timer runs on the test's fake clock.
  setTimeout: (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
}))
vi.mock('../../host/electron-peer-session', () => ({ answerPeer: mocks.answerPeer }))
let stop = () => {}
afterEach(() => {
  stop()
  vi.useRealTimers()
})
async function slowLink(mbps: number, first: DesktopRoute) {
  const link = await connect(mocks, mbps, first)
  stop = link.stop
  return link
}

it.each([1, 2, 5, 10].flatMap((mbps) => [1.5, 3.9].map((mb) => [mbps, mb])))(
  'delivers over %d Mbps a %d MB reply without changing routes',
  async (mbps, mb) => {
    const { path, typed, switches, results } = await slowLink(mbps, 'direct')
    const start = performance.now()
    path.delivery.send(JSON.stringify({ id: 'big', method: 'read', size: mb * 1e6 }))
    let keys = 0
    while (!results.has('big') && performance.now() - start < 120000) {
      keys++
      path.delivery.send(JSON.stringify({ at: performance.now() }))
      await vi.advanceTimersByTimeAsync(200)
    }
    // Two base64 layers and framing, plus a tenth for pauses.
    expect(results.get('big')! - start).toBeLessThan(((mb * 1.95 * 8) / mbps) * 1100 + 1000)
    expect(switches).toEqual(['direct'])
    expect(typed.length).toBeGreaterThanOrEqual(keys - 1)
    expect(Math.max(...typed)).toBeLessThan(500)
  }
)

it.each([1, 10])('replaces a route over %d Mbps that only delivers downwards', async (mbps) => {
  const { path, state, switches } = await slowLink(mbps, 'direct')
  path.delivery.send(JSON.stringify({ id: 'big', method: 'read', size: 7.5e6 }))
  await vi.advanceTimersByTimeAsync(1000)
  state.deaf = 'direct'
  const start = performance.now()
  const direct = path.active
  while (path.active === direct && performance.now() - start < 30000) {
    await vi.advanceTimersByTimeAsync(50)
  }
  expect(performance.now() - start).toBeLessThan(10000)
  await vi.advanceTimersByTimeAsync(5000)
  expect(switches).toEqual(['direct', 'peer'])
})

it('waits for a large reply to finish before upgrading', async () => {
  const { path, switches, results } = await slowLink(5, 'peer')
  await vi.advanceTimersByTimeAsync(64000)
  path.delivery.send(JSON.stringify({ id: 'big', method: 'read', size: 3e6 }))
  let changed = 0
  while (!results.has('big') || !changed) {
    await vi.advanceTimersByTimeAsync(20)
    changed ||= switches.length > 1 ? performance.now() : 0
  }
  expect(changed).toBeGreaterThanOrEqual(results.get('big')!)
  expect(switches).toEqual(['peer', 'direct'])
})

it('finishes large transfers both ways whatever stalls interrupt them', async () => {
  for (let seed = 1; seed <= 40; seed++) {
    const next = (n: number) => ((Math.sin(seed * 97 + n * 31) + 1) * 5000) % 1
    const { path, results, up, down } = await slowLink(100, 'direct')
    const start = performance.now()
    path.delivery.send(JSON.stringify({ id: 'big', method: 'read', size: 7e6 }))
    path.delivery.send(JSON.stringify({ id: 'up', method: 'write', size: 1, x: 'x'.repeat(3e6) }))
    let stalled = 0
    for (let n = 0; n < 3; n++) {
      await vi.advanceTimersByTimeAsync(next(4 * n) * 700)
      const ms = 1000 + next(4 * n + 1) * 1400
      const side = next(4 * n + 2)
      for (const lane of side < 0.4 ? [up, down] : side < 0.7 ? [up] : [down]) {
        lane.stall(ms)
      }
      await vi.advanceTimersByTimeAsync(ms)
      stalled += ms
    }
    while (results.size < 2 && performance.now() - start < 60000) {
      await vi.advanceTimersByTimeAsync(50)
    }
    expect([...results.keys()].sort(), `seed ${seed}`).toEqual(['big', 'up'])
    // Two seconds at full rate.
    expect(performance.now() - start - stalled, `seed ${seed}`).toBeLessThan(6000)
    await vi.advanceTimersByTimeAsync(100)
    expect(path.delivery.bytes, `seed ${seed}`).toBe(0)
    stop()
  }
})
