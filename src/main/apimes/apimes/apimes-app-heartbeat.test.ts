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
  it('sends the install, version and platform, then follows the server interval', async () => {
    const h = harness([{ status: 200, body: { signed_in: false, next_beat_seconds: 120 } }])
    startApimesAppHeartbeat(h.deps)
    await h.flush()
    expect(h.sent).toHaveLength(1)
    expect(h.sent[0].url).toBe(`https://apimes.test${HEARTBEAT_PATH}`)
    expect(h.sent[0].body).toEqual({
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
