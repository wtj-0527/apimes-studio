import { afterEach, expect, it, vi } from 'vitest'
import { AuthorizationUnavailable } from './desktop-authorization-response'
import { DesktopRecovery } from './desktop-recovery'
import { slowLink } from './desktop-slow-link.fixture'

const mocks = vi.hoisted(() => ({ dialCandidate: vi.fn(), answerPeer: vi.fn() }))
vi.mock('./desktop-candidate-dial', () => ({ dialCandidate: mocks.dialCandidate }))
vi.mock('./desktop-authenticate', () => ({ authenticate: async () => ({}) }))
vi.mock('./desktop-path-signaling', () => ({
  pathSignaling: () => ({ close: () => {}, request: async () => {} })
}))
vi.mock('../../host/electron-peer-session', () => ({ answerPeer: mocks.answerPeer }))
let stop = () => {}
afterEach(() => {
  stop()
  vi.useRealTimers()
})

class Control extends DesktopRecovery {
  serviceDown = false
  live = () => this.authorized && !this.signal.aborted
  close = () => {
    this.lifetime.abort()
    this.negotiate()
  }
  protected disconnected() {
    this.pair(false)
  }
  pair(on: boolean) {
    this.authenticated = on
    if (on) {
      this.pairEpoch++
      this.onPaired?.()
    } else {
      this.onDataLost?.()
    }
  }
  constructor() {
    super('device')
    this.resumable = true
    this.continuity = true
    this.arm(performance.now() + 30000)
    this.negotiate(
      {
        enabled: () => true,
        request: async (action, body, operationId) => {
          if (this.serviceDown) {
            throw new AuthorizationUnavailable()
          }
          const serverNow = Date.now()
          if (action === 'watch') {
            // ast-grep-ignore: test-no-real-time-wait -- this timer runs on the test's fake clock.
            await new Promise((resolve) => setTimeout(resolve, 10000))
            return { serverNow, changed: false }
          }
          return {
            ...body,
            operationId,
            serverNow,
            side: 'device',
            expiresAt: serverNow + 30000,
            planExpiresAt: serverNow + 900000,
            offlineUntil: serverNow + 300000
          }
        }
      },
      'grant',
      'session'
    )
    this.connected('direct')
    this.pair(true)
  }
}

type Fault = 'service' | 'pairing' | 'network' | 'sleep' | 'host'
// Each fault starts and ends at its own time, in seconds from the first one.
async function outage(faults: Partial<Record<Fault, [number, number]>>) {
  vi.useFakeTimers({
    toFake: ['performance', 'Date', 'setTimeout', 'clearTimeout', 'setImmediate', 'clearImmediate']
  })
  const control = new Control()
  const link = await slowLink(mocks, 100, 'direct', { plan: ['direct'], device: control })
  stop = link.stop
  const dial = mocks.dialCandidate.getMockImplementation()!
  let connected = true
  mocks.dialCandidate.mockImplementation(async (route) => (connected ? dial(route) : null))
  const set: Record<Fault, (down: boolean) => void> = {
    service: (down) => (control.serviceDown = down),
    pairing: (down) => control.pair(!down),
    network: (down) => {
      connected = !down
      if (down) {
        link.sever()
      }
    },
    sleep: (down) => (down ? control.suspend(true) : control.wake()),
    host: (down) => (link.hostControl.online = !down)
  }
  for (const fault of ['service', 'pairing', 'network', 'sleep', 'host'] as const) {
    const times = faults[fault]
    if (times) {
      setTimeout(() => set[fault](true), times[0] * 1000)
      setTimeout(() => set[fault](false), times[1] * 1000)
    }
  }
  const last = Math.max(...Object.values(faults).map(([, end]) => end))
  await vi.advanceTimersByTimeAsync(last * 1000)
  const recovered = performance.now()
  // A refused bind is only given up after ten seconds.
  while (!link.path.active && performance.now() - recovered < 20000) {
    await vi.advanceTimersByTimeAsync(50)
  }
  const label = JSON.stringify(faults)
  expect(link.path.active?.route, label).toBe('direct')
  expect(control.signal.aborted, label).toBe(false)
  expect(link.ended, label).toEqual([])
  link.path.delivery.send(JSON.stringify({ id: 'after', method: 'read', size: 1 }))
  await vi.advanceTimersByTimeAsync(500)
  expect(link.results.has('after'), label).toBe(true)
  link.stop()
}

it('reconnects when authorization returns after pairing', () =>
  outage({ network: [0, 40], pairing: [0, 40], service: [0, 40.5] }))

it('reconnects when authorization returns after waking', () =>
  outage({ sleep: [0, 20], service: [1, 20.3] }))

it('reconnects whatever order everything returns in', async () => {
  let state = 7
  const next = () => {
    state = (Math.imul(state, 48271) >>> 0) % 2147483647
    return state / 2147483647
  }
  for (let seed = 0; seed < 300; seed++) {
    const faults: Partial<Record<Fault, [number, number]>> = {}
    for (const fault of ['service', 'pairing', 'network', 'sleep', 'host'] as const) {
      if (next() < 0.6) {
        const start = next() * 30
        faults[fault] = [start, start + 1 + next() * (59 - start)]
      }
    }
    faults.network ??= [0, 20]
    await outage(faults)
  }
})
