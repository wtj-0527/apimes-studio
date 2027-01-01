import { DesktopStats } from '../desktop-remote/desktop-stats'
import { PhoneStats } from '../p2p/phone-stats'
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_BEAT_MS,
  HEARTBEAT_PATH,
  heartbeatDisabled,
  nextBeatMs,
  startApimesAppHeartbeat,
  type HeartbeatAnswer,
  type HeartbeatDeps
} from './apimes-app-heartbeat'

type Sent = { url: string; body: Record<string, unknown>; headers: Record<string, string> }

function harness(answers: (HeartbeatAnswer | Error)[], over: Partial<HeartbeatDeps> = {}) {
  const sent: Sent[] = []
  const timers: { run: () => void; ms: number; cancelled: boolean }[] = []
  let key: string | null = null
  const deps: HeartbeatDeps = {
    // The shared ones carry what other test files in this worker counted.
    stats: new PhoneStats(),
    desktop: new DesktopStats(),
    installId: () => '0b6f3c1e-8d7a-4c55-9b0e-2f1a7d9c4e61',
    apimesKey: () => key,
    baseUrl: () => 'https://apimes.test',
    info: async () => ({
      app_version: '1.2.0',
      platform: 'linux',
      arch: 'x64',
      os_version: 'Ubuntu 26.04 LTS'
    }),
    post: async (url, body, headers) => {
      sent.push({ url, body: JSON.parse(body), headers })
      const next = answers.shift() ?? { status: 200, body: {} }
      if (next instanceof Error) {
        throw next
      }
      return next
    },
    schedule: (run, ms) => {
      const timer = { run, ms, cancelled: false }
      timers.push(timer)
      return () => {
        timer.cancelled = true
      }
    },
    ...over
  }
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0))
  const fire = async () => {
    const timer = timers.at(-1)!
    timer.run()
    await flush()
  }
  return { deps, sent, timers, flush, fire, signIn: (k: string | null) => (key = k) }
}

describe('APIMes app heartbeat', () => {
  it('reports the applied channel until a valid legacy reply clears it', async () => {
    let stable = false
    const h = harness(
      [
        { status: 200, body: { update_channel: 'stable' } },
        new Error('offline'),
        { status: 500, body: { next_beat_seconds: 60 } },
        { status: 200, body: null },
        { status: 200, body: { error: 'invalid' } },
        { status: 200, body: { next_beat_seconds: 60, update_channel: 'other' } },
        { status: 200, body: { next_beat_seconds: 60 } }
      ],
      {
        followsStableChannel: () => stable,
        onStableChannel: (enabled) => {
          stable = enabled
        }
      }
    )
    const stop = startApimesAppHeartbeat(h.deps)
    await h.flush()
    expect(h.sent[0].body).not.toHaveProperty('update_channel')
    for (let i = 0; i < 6; i++) {
      await h.fire()
      expect(h.sent.at(-1)?.body.update_channel).toBe('stable')
    }
    await h.fire()
    expect(h.sent.at(-1)?.body).not.toHaveProperty('update_channel')
    stop()
  })

  it('sends the install, version and platform, then follows the server interval', async () => {
    const h = harness([{ status: 200, body: { signed_in: false, next_beat_seconds: 120 } }])
    startApimesAppHeartbeat(h.deps)
    await h.flush()
    expect(h.sent).toHaveLength(1)
    expect(h.sent[0].url).toBe(`https://apimes.test${HEARTBEAT_PATH}`)
    expect(h.sent[0].body).toEqual({
      phone_routes: { lan: 0, p2p: 0, relay: 0 },
      install_id: '0b6f3c1e-8d7a-4c55-9b0e-2f1a7d9c4e61',
      app_version: '1.2.0',
      platform: 'linux',
      arch: 'x64',
      os_version: 'Ubuntu 26.04 LTS'
    })
    expect(h.sent[0].headers.authorization).toBeUndefined()
    expect(h.timers.at(-1)!.ms).toBe(120_000)

    // Signed in by the next beat: the device key goes along.
    h.signIn('sk-device')
    await h.fire()
    expect(h.sent[1].headers.authorization).toBe('Bearer sk-device')
    expect(h.timers.at(-1)!.ms).toBe(DEFAULT_BEAT_MS)
  })

  it('backs off on failures and recovers', async () => {
    const h = harness([
      new Error('offline'),
      { status: 503, body: null },
      new Error('offline'),
      { status: 200, body: { next_beat_seconds: 300 } }
    ])
    startApimesAppHeartbeat(h.deps)
    await h.flush()
    expect(h.timers.at(-1)!.ms).toBe(DEFAULT_BEAT_MS)
    await h.fire()
    expect(h.timers.at(-1)!.ms).toBe(2 * DEFAULT_BEAT_MS)
    await h.fire()
    expect(h.timers.at(-1)!.ms).toBe(4 * DEFAULT_BEAT_MS)
    await h.fire()
    expect(h.timers.at(-1)!.ms).toBe(DEFAULT_BEAT_MS)
  })

  it('waits an hour when rate limited and stops on a refused request', async () => {
    const h = harness([
      { status: 429, body: { error: 'rate_limited' } },
      { status: 400, body: { error: 'invalid_request' } }
    ])
    startApimesAppHeartbeat(h.deps)
    await h.flush()
    expect(h.timers.at(-1)!.ms).toBe(60 * 60_000)
    await h.fire()
    expect(h.timers).toHaveLength(1)
  })

  it('does nothing without an install id, and stop cancels the next beat', async () => {
    const none = harness([], { installId: () => '' })
    startApimesAppHeartbeat(none.deps)
    await none.flush()
    expect(none.sent).toHaveLength(0)
    expect(none.timers).toHaveLength(0)

    const h = harness([])
    const stop = startApimesAppHeartbeat(h.deps)
    await h.flush()
    stop()
    expect(h.timers.at(-1)!.cancelled).toBe(true)
  })

  it('clamps the server interval', () => {
    expect(nextBeatMs({ next_beat_seconds: 5 })).toBe(60_000)
    expect(nextBeatMs({ next_beat_seconds: 99_999 })).toBe(60 * 60_000)
    expect(nextBeatMs({ next_beat_seconds: 'x' })).toBe(DEFAULT_BEAT_MS)
    expect(nextBeatMs(null)).toBe(DEFAULT_BEAT_MS)
  })

  it('is off in development builds and when the user opts out', () => {
    expect(heartbeatDisabled({}, true)).toBe(false)
    expect(heartbeatDisabled({}, false)).toBe(true)
    expect(heartbeatDisabled({ DO_NOT_TRACK: '1' }, true)).toBe(true)
    expect(heartbeatDisabled({ APIMES_STUDIO_NO_HEARTBEAT: 'true' }, true)).toBe(true)
    expect(heartbeatDisabled({ DO_NOT_TRACK: '0' }, true)).toBe(false)
  })

  it('reports what APIMes requires after each beat, and nothing after a failure', async () => {
    const seen: unknown[] = []
    const h = harness(
      [
        { status: 200, body: { update_required: { reason: 'min_version', min_version: '1.3.0' } } },
        { status: 503, body: null },
        { status: 200, body: { next_beat_seconds: 300 } }
      ],
      { onUpdateRequired: (required) => seen.push(required) }
    )
    startApimesAppHeartbeat(h.deps)
    await h.flush()
    expect(seen).toEqual([{ reason: 'min_version', minVersion: '1.3.0' }])
    await h.fire()
    expect(seen).toHaveLength(1)
    await h.fire()
    expect(seen).toEqual([{ reason: 'min_version', minVersion: '1.3.0' }, null])
  })
})

it('retries an immutable batch and separates later channel activity until success', async () => {
  const stats = new PhoneStats()
  const attempt = stats.start('session', 'secret-link')
  const h = harness([new Error('offline'), { status: 503, body: null }], { stats })
  startApimesAppHeartbeat(h.deps)
  await h.flush()
  attempt.connected()
  attempt.bytes(130)
  await h.fire()
  attempt.bytes(25)
  attempt.end('lost')
  await h.fire()
  await h.fire()
  await h.fire()
  const batches = h.sent.map((s) => s.body.p2p)
  expect(batches[0]).toMatchObject({
    batch_id: expect.any(String),
    session: { attempts: 1, connected: 0, bytes: 0 }
  })
  expect(batches.slice(1, 3)).toEqual([batches[0], batches[0]])
  expect(batches[3]).toMatchObject({
    session: { attempts: 0, connected: 1, bytes: 155, dropped: 1 }
  })
  const first = batches[0]
  if (!first || typeof first !== 'object' || !('batch_id' in first)) {
    throw new Error('Missing retry batch')
  }
  expect(batches[3]).not.toMatchObject({ batch_id: first.batch_id })
  expect(batches[4]).toBeUndefined()
  expect(JSON.stringify(h.sent)).not.toContain('secret-link')
})

it('keeps the largest counters under the legacy byte limit and never acknowledges omitted data', async () => {
  const stats = new PhoneStats()
  stats.start('download', 'secret')
  const snapshot = stats.snapshot()
  const limits: Record<string, number> = {
    bytes: 2 ** 40,
    max: 600_000,
    sum: 600_000_000_000,
    lan: 10000,
    relay: 10000,
    p2p: 10000
  }
  const max = JSON.parse(
    JSON.stringify(snapshot, (key, value) =>
      typeof value === 'number' ? (limits[key] ?? 1_000_000) : value
    )
  )
  let large = true
  const h = harness([], {
    stats,
    installId: () => 'a'.repeat(64),
    info: async () => ({
      app_version: '1'.repeat(32),
      platform: 'linux',
      arch: 'arm64',
      os_version: '\u0001'.repeat(large ? 220 : 64),
      machine_id: 'a'.repeat(64),
      build_hash: 'b'.repeat(64)
    })
  })
  startApimesAppHeartbeat(h.deps)
  await h.flush()
  expect(h.sent[0].body.p2p).toBeUndefined()
  large = false
  await h.fire()
  expect(h.sent[1].body.p2p).toEqual(snapshot.p2p)
  expect(Buffer.byteLength(JSON.stringify({ ...h.sent[1].body, ...max }))).toBeLessThanOrEqual(2048)
})

it('retries the same desktop batch and acknowledges only the sent counters', async () => {
  const desktop = new DesktopStats()
  const direct = desktop.dial()
  direct.authenticated('direct')
  direct.finish(false)
  const h = harness([{ status: 503, body: {} }], { desktop })
  startApimesAppHeartbeat(h.deps)
  await h.flush()
  const relay = desktop.dial()
  relay.authenticated('relay')
  relay.finish(false)
  await h.fire()
  expect(h.sent[0]!.body.desktop_links).toMatchObject({
    batch_id: expect.any(String),
    direct: { connected: 1 }
  })
  expect(h.sent[1]!.body.desktop_links).toEqual(h.sent[0]!.body.desktop_links)
  await h.fire()
  expect(h.sent[2]!.body.desktop_links).toMatchObject({
    direct: { connected: 0 },
    relay: { connected: 1 }
  })
  await h.fire()
  expect(h.sent[3]!.body.desktop_links).toBeUndefined()
})

it('keeps the original cutoff on retry and reports the full outage in the next span', async () => {
  let now = 1000
  const desktop = new DesktopStats(() => now)
  now += 60_000
  const direct = desktop.dial()
  direct.authenticated('direct')
  now += 240_000
  const h = harness([{ status: 503, body: {} }], { desktop })
  startApimesAppHeartbeat(h.deps)
  await h.flush()
  expect(h.sent[0].body.desktop_links).toMatchObject({
    span_ms: 300_000,
    direct: { open_ms: 240_000 }
  })
  now += 90 * 60_000
  await h.fire()
  expect(h.sent[1].body.desktop_links).toEqual(h.sent[0].body.desktop_links)
  now += 300_000
  await h.fire()
  expect(h.sent[2].body.desktop_links).toMatchObject({
    span_ms: 5_700_000,
    direct: { open_ms: 5_700_000, connected: 0 }
  })
})

it('alternates oversized combined batches without acknowledging omitted counters', async () => {
  const stats = new PhoneStats()
  let now = 0
  const desktop = new DesktopStats(() => now)
  stats.start('download', 'secret')
  const link = desktop.dial()
  link.authenticated('peer')
  link.roundTrip(42)
  now = 300_000
  const h = harness([], {
    stats,
    desktop,
    info: async () => ({
      app_version: '1.2.3',
      platform: 'linux',
      arch: 'x64',
      os_version: '\u0001'.repeat(170)
    })
  })
  startApimesAppHeartbeat(h.deps)
  await h.flush()
  expect(h.sent[0].body.p2p).toBeDefined()
  expect(h.sent[0].body.desktop_links).toBeUndefined()
  stats.start('session', 'secret')
  const pending = stats.snapshot().p2p
  now += 300_000
  await h.fire()
  expect(h.sent[1].body.desktop_links).toMatchObject({
    span_ms: 300_000,
    peer: { open_ms: 300_000, rtt_sum: 42 }
  })
  expect(h.sent[1].body.p2p).toBeUndefined()
  now += 300_000
  await h.fire()
  expect(h.sent[2].body.p2p).toEqual(pending)
  now += 300_000
  await h.fire()
  expect(h.sent[3].body.desktop_links).toMatchObject({
    span_ms: 600_000,
    peer: { open_ms: 600_000 }
  })
  for (const { body } of h.sent) {
    expect(Buffer.byteLength(JSON.stringify(body))).toBeLessThanOrEqual(2048)
  }
})
