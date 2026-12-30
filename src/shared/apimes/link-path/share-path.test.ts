import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { resumeSecret, type Carrier } from './desktop-path'
import type { Payload } from './desktop-delivery'
import { NODE_RELAY_CLIENT_PLATFORM } from '../../remote-runtime/relay/client/node/node-relay-client-platform'
import { SharePath } from './share-path'
import { SharePathClient } from './share-path-client'

const MB = 1024 * 1024
const open: SharePath[] = []
beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  open.splice(0).forEach((path) => path.close())
  vi.useRealTimers()
})

/** As the device's client does: again and again, until a route holds. */
function returnToRelay(path: SharePath) {
  if (open.includes(path) && path.needsRoute) {
    path.proposeRelay()
    setTimeout(() => returnToRelay(path), 4_000)
  }
}

/**
 * Both ends of one share, moved to a direct route; `keeps` never says over the relay that it moved.
 * `behind`: that word is stuck in the relay's queue, and so is all `keeps` puts there after it.
 */
async function moved(keeps: 'host' | 'device' | null, behind = false) {
  const failed: string[] = []
  const got: Payload[] = []
  const back: Payload[] = []
  const late: (() => void)[] = []
  const end = (side: 'host' | 'device', other: () => SharePath): SharePath => {
    const path: SharePath = new SharePath(
      side,
      `person of ${side}`,
      {
        send: (text) => {
          if (side === keeps && (text.includes('"moved"') || (behind && late.length))) {
            late.push(() => other().receive(text))
          } else {
            setTimeout(() => other().receive(text), 2)
          }
          return true
        },
        transcript: () => 'relay',
        queued: () => 0
      },
      {
        deliver: (body) => void (side === keeps ? back : got).push(body),
        control: () => {},
        route: () => {},
        lost: () => side === 'device' && returnToRelay(path),
        fail: (reason) => {
          if (side !== keeps || behind) {
            failed.push(reason)
            path.close()
          }
        }
      }
    )
    open.push(path)
    return path
  }
  const host = end('host', () => device)
  const device: SharePath = end('device', () => host)
  const key = resumeSecret()
  const ends = { host: host.start(key), device: device.start(key) }
  const carrier = (to: 'host' | 'device'): Carrier => ({
    route: 'peer',
    transcript: 'direct',
    send: (value) => setTimeout(() => ends[to].receive(to === 'host' ? far : near, value), 1),
    busy: () => false,
    close: () => {}
  })
  const near = carrier('host')
  const far = carrier('device')
  ends.device.propose(near)
  await vi.advanceTimersByTimeAsync(50)
  expect([host.route, device.route]).toEqual(['peer', 'peer'])
  return { host, device, failed, got, back, sayMoved: () => late.splice(0).forEach((say) => say()) }
}

it.each(['host', 'device'] as const)(
  'bounds what a %s that never says it moved can make the other end keep',
  async (keeps) => {
    const t = await moved(keeps)
    // Acknowledged or not, all that is sent would be kept.
    const sender = t[keeps]
    let sent = 0
    while (sent < 40 && !t.failed.length) {
      sent += sender.send(new Uint8Array(4 * MB)) ? 1 : 0
      const { delivery } = sender
      Reflect.set(delivery!, 'budget', { ...idle })
      await vi.advanceTimersByTimeAsync(100)
    }
    expect(t.failed).toEqual(['delivery_failed'])
    expect(sent).toBeLessThanOrEqual(4)
    expect(t.got).toEqual([])
  }
)
const idle = {
  sending: 0,
  congested: false,
  fits: () => true,
  send: () => {},
  receive: () => {},
  clear: () => {}
}

it.each(['host', 'device'] as const)(
  'only leaves the direct route when the %s never says it moved',
  async (keeps) => {
    const t = await moved(keeps)
    const victim = keeps === 'host' ? t.device : t.host
    await vi.advanceTimersByTimeAsync(9_000)
    expect(victim.route).not.toBe('peer')
    expect(t.failed).toEqual([])
    await vi.advanceTimersByTimeAsync(31_000)
    expect(t.failed).toEqual([])
  }
)

it('handles what came early once, in order, when the word that it moved was only slow', async () => {
  const t = await moved('device')
  const sent = Array.from({ length: 300 }, (_, n) => `"${n}"`)
  sent.forEach((text) => expect(t.device.send(text)).toBe(true))
  await vi.advanceTimersByTimeAsync(1_000)
  expect(t.got).toEqual([])
  t.sayMoved()
  t.device.send('"last"')
  await vi.advanceTimersByTimeAsync(40_000)
  expect(t.got).toEqual([...sent, '"last"'])
  expect([t.device.delivery!.bytes, t.failed]).toEqual([0, []])
})

it.each(['host', 'device'] as const)(
  'loses and repeats nothing when the word that the %s moved waits 35 seconds in the relay’s queue',
  async (keeps) => {
    const t = await moved(keeps, true)
    const other = keeps === 'host' ? 'device' : 'host'
    const sent: string[] = []
    for (let n = 0; n < 35; n++) {
      sent.push(`"${n}"`)
      expect([t[keeps].send(sent[n]!), t[other].send(sent[n]!)]).toEqual([true, true])
      await vi.advanceTimersByTimeAsync(1_000)
    }
    expect(t[other].route).not.toBe('peer')
    expect([t.got, t.failed]).toEqual([[], []])
    t.sayMoved()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(t.got).toEqual(sent)
    expect(t.back).toEqual(sent)
    expect([t[keeps].delivery!.bytes, t[other].delivery!.bytes, t.failed]).toEqual([0, 0, []])
  }
)

it('moves to a direct route only once the word that it moved can cross the relay in time', async () => {
  let lagMs = 9_000
  const got: Payload[] = []
  const routes: string[] = []
  const link = (side: 'host' | 'device', other: () => SharePath): SharePath => {
    // As the relay does: in order, so nothing sent now overtakes what is still queued.
    let clearAt = 0
    const path: SharePath = new SharePath(
      side,
      `person of ${side}`,
      {
        send: (text) => {
          clearAt = Math.max(clearAt, performance.now() + lagMs)
          setTimeout(() => other().receive(text), clearAt - performance.now())
          return true
        },
        transcript: () => 'relay',
        queued: () => 0
      },
      {
        deliver: (body) => void got.push(body),
        control: () => {},
        route: (route) => void routes.push(`${side} ${route}`),
        lost: () => void routes.push(`${side} lost`),
        fail: (reason) => void routes.push(`${side} ${reason}`)
      }
    )
    open.push(path)
    return path
  }
  const host = link('host', () => device)
  const device: SharePath = link('device', () => host)
  let caughtUp: boolean | undefined
  const wait = () => {
    caughtUp = undefined
    device.relayCaughtUp().then(
      () => (caughtUp = true),
      () => (caughtUp = false)
    )
  }

  // An 18 s round trip: a route opened now would be dropped before either end hears the other moved.
  wait()
  await vi.advanceTimersByTimeAsync(19_000)
  expect(caughtUp).toBeUndefined()
  await vi.advanceTimersByTimeAsync(2_000)
  expect(caughtUp).toBe(false)

  // At 25 s the first check's echo lands while the next one waits; it answers only the first.
  await vi.advanceTimersByTimeAsync(40_000)
  lagMs = 12_500
  wait()
  await vi.advanceTimersByTimeAsync(23_000)
  wait()
  await vi.advanceTimersByTimeAsync(4_000)
  expect(caughtUp).toBeUndefined()
  await vi.advanceTimersByTimeAsync(17_000)
  expect(caughtUp).toBe(false)

  await vi.advanceTimersByTimeAsync(20_000)
  lagMs = 1_000
  wait()
  await vi.advanceTimersByTimeAsync(2_500)
  expect(caughtUp).toBe(true)
  const key = resumeSecret()
  const ends = { host: host.start(key), device: device.start(key) }
  const carrier = (to: 'host' | 'device'): Carrier => ({
    route: 'peer',
    transcript: 'direct',
    send: (value) => setTimeout(() => ends[to].receive(to === 'host' ? far : near, value), 1),
    busy: () => false,
    close: () => {}
  })
  const near = carrier('host')
  const far = carrier('device')
  ends.device.propose(near)
  await vi.advanceTimersByTimeAsync(50)
  device.send('"hello"')
  await vi.advanceTimersByTimeAsync(12_000)
  expect(got).toEqual(['"hello"'])
  expect(routes.toSorted()).toEqual(['device peer', 'host peer'])
})

it('goes on trying a direct route that keeps failing while the share is used every 30 to 45 seconds', async () => {
  let tries = 0
  const client = new SharePathClient({
    platform: NODE_RELAY_CLIENT_PLATFORM,
    hostPublicKeyB64: 'host',
    credential: { kind: 'device-key', deviceId: 'd', sign: async () => new Uint8Array() },
    relay: { send: () => true, transcript: () => 'relay', queued: () => 0 },
    direct: {
      dial: async () => {
        tries++
        throw new Error('closed')
      }
    },
    deliver: () => {},
    fail: () => {}
  })
  client.receive('~{"t":"open"}')
  const triesIn = async (uses: number) => {
    const before = tries
    for (let n = 0; n < uses; n++) {
      client.send('"ask"')
      await vi.advanceTimersByTimeAsync(300)
      client.receive('"answer"')
      await vi.advanceTimersByTimeAsync([30_000, 45_000, 37_000][n % 3]!)
    }
    return tries - before
  }
  await triesIn(12)
  // Each at most 2 minutes and one use after the last.
  expect(await triesIn(48)).toBeGreaterThanOrEqual(10)
  client.close()
  expect(await triesIn(6)).toBe(0)
})
