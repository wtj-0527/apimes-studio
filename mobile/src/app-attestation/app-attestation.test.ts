import { describe, expect, it, vi } from 'vitest'
import {
  APIMES_APP_ATTEST_URL,
  createAppAttestation,
  type AppAttestationDeps
} from './app-attestation'

const HOUR = 60 * 60 * 1000

function harness(over: Partial<AppAttestationDeps> = {}, replies: Response[] = []) {
  let now = Date.parse('2026-12-09T10:00:00Z')
  let foreground: (() => void) | null = null
  const calls: { url: string; body?: unknown }[] = []
  const saved: unknown[] = []
  const deps: AppAttestationDeps = {
    native: { platform: 'android', attest: async (challenge) => [`leaf-for-${challenge}`, 'root'] },
    appVersion: '0.0.76',
    now: () => now,
    fetch: async (input, init) => {
      calls.push({
        url: String(input),
        body: init?.body ? JSON.parse(String(init.body)) : undefined
      })
      const next = replies.shift()
      if (next) {
        return next
      }
      return String(input).endsWith('/challenge')
        ? Response.json({ challenge: `c${calls.length}` })
        : Response.json({
            token: `token-${calls.length}`,
            expires_at: new Date(now + 24 * HOUR).toISOString()
          })
    },
    load: async () => null,
    save: async (token) => {
      saved.push(token)
    },
    subscribeForeground: (run) => {
      foreground = run
      return () => {}
    },
    ...over
  }
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0))
  return {
    deps,
    calls,
    saved,
    flush,
    advance: (ms: number) => (now += ms),
    foreground: () => foreground?.()
  }
}

describe('APIMes app attestation', () => {
  it('attests on start and keeps the token until it nears expiry', async () => {
    const h = harness()
    const a = createAppAttestation(h.deps)
    expect(a.token()).toBeNull()
    a.start()
    await vi.waitFor(() => expect(a.token()).toBe('token-2'))
    expect(h.calls[0]?.url).toBe(`${APIMES_APP_ATTEST_URL}/challenge`)
    expect(h.calls[1]).toEqual({
      url: APIMES_APP_ATTEST_URL,
      body: {
        platform: 'android',
        challenge: 'c1',
        app_version: '0.0.76',
        chain: ['leaf-for-c1', 'root']
      }
    })
    expect(h.saved).toHaveLength(1)

    // Fresh: foreground does nothing; within two hours of expiry it renews.
    h.advance(20 * HOUR)
    h.foreground()
    await h.flush()
    expect(h.calls).toHaveLength(2)
    h.advance(3 * HOUR)
    h.foreground()
    await vi.waitFor(() => expect(a.token()).toBe('token-4'))
    // Expired tokens are never handed out.
    h.advance(25 * HOUR)
    expect(a.token()).toBeNull()
  })

  it('sends the iOS key id and attestation', async () => {
    const h = harness({
      native: { platform: 'ios', attest: async () => ({ keyId: 'a2V5', attestation: 'YXR0' }) }
    })
    const a = createAppAttestation(h.deps)
    await a.refresh()
    expect(h.calls[1]?.body).toMatchObject({ platform: 'ios', key_id: 'a2V5', attestation: 'YXR0' })
    expect(a.token()).toBe('token-2')
  })

  it('reuses a stored token and backs off after a refusal', async () => {
    const h = harness(
      {
        load: async () => ({ token: 'stored', expiresAt: Date.parse('2026-12-10T08:00:00Z') })
      },
      []
    )
    const a = createAppAttestation(h.deps)
    a.start()
    await vi.waitFor(() => expect(a.token()).toBe('stored'))
    await h.flush()
    expect(h.calls).toHaveLength(0)

    const refused = harness({}, [
      Response.json({ challenge: 'c' }),
      new Response('{}', { status: 403 })
    ])
    const b = createAppAttestation(refused.deps)
    await b.refresh()
    expect(b.token()).toBeNull()
    await b.refresh()
    expect(refused.calls).toHaveLength(2)
    refused.advance(31 * 60 * 1000)
    await b.refresh()
    expect(b.token()).toBe('token-4')
  })

  it('does nothing where the device cannot attest', async () => {
    const h = harness({ native: null })
    const a = createAppAttestation(h.deps)
    await a.refresh(true)
    expect(h.calls).toHaveLength(0)
    expect(a.token()).toBeNull()
  })
})

it.each([400, 403, 426])('honors HTTP %i even on forced checks and foreground', async (status) => {
  const h = harness({}, [
    Response.json({ challenge: 'valid' }),
    Response.json({ error: 'other' }, { status })
  ])
  const a = createAppAttestation(h.deps)
  a.start()
  await a.refresh()
  h.advance(60_000)
  h.foreground()
  await a.refresh(true)
  expect(a.status()).toBe(`rejected ${status}`)
  expect(h.calls).toHaveLength(2)
})

it('backs off transient failures, stops automatic retries and recovers on foreground', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-09T10:00:00Z'))
  try {
    const h = harness(
      { now: Date.now },
      [503, 408, 500].map((status) => new Response(null, { status }))
    )
    const a = createAppAttestation(h.deps)
    a.start()
    await a.refresh()
    expect(a.status()).toBe('network failure')
    await vi.advanceTimersByTimeAsync(2_000)
    expect(h.calls).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(4_999)
    expect(h.calls).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(14_000)
    expect(h.calls).toHaveLength(3)
    h.foreground()
    await vi.advanceTimersByTimeAsync(0)
    expect(a.token()).toBe('token-5')
  } finally {
    vi.useRealTimers()
  }
})

it('releases a timed out request and coalesces recovery signals', async () => {
  vi.useFakeTimers()
  try {
    let requests = 0
    const h = harness({
      fetch: async (_, init) => {
        requests++
        return new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('timeout')))
        })
      }
    })
    const a = createAppAttestation(h.deps)
    a.start()
    const pending = a.refresh()
    await vi.advanceTimersByTimeAsync(15_000)
    await pending
    expect(a.status()).toBe('network failure')
    h.foreground()
    h.foreground()
    expect(requests).toBe(2)
    await vi.advanceTimersByTimeAsync(15_000)
    h.foreground()
    expect(requests).toBe(2)
  } finally {
    vi.useRealTimers()
  }
})

it.each(['ios', 'android'] as const)(
  'keeps %s proof failures private and out of network recovery',
  async (platform) => {
    const attest = async (): Promise<never> => {
      throw Object.assign(new Error('sensitive message'), {
        code: platform === 'ios' ? 'ERR_APP_ATTEST_KEY' : 'unknown-private-code'
      })
    }
    const h = harness({ native: { platform, attest } })
    const check = createAppAttestation(h.deps)
    await check.refresh()
    expect(check.status()).toBe(
      platform === 'ios'
        ? 'device failure ERR_APP_ATTEST_KEY'
        : 'device failure ERR_KEY_ATTESTATION'
    )
    await check.refresh(true)
    expect(h.calls).toHaveLength(1)
  }
)

it('replaces an expired challenge before submitting another proof', async () => {
  vi.useFakeTimers()
  try {
    const h = harness({}, [
      Response.json({ challenge: 'old' }),
      Response.json({ error: 'challenge_expired' }, { status: 400 })
    ])
    const check = createAppAttestation(h.deps)
    await check.refresh()
    expect(check.status()).toBe('service failure 400 challenge_expired')
    h.advance(5000)
    await vi.advanceTimersByTimeAsync(5000)
    expect(h.calls[3]?.body).toMatchObject({ challenge: 'c3', chain: ['leaf-for-c3', 'root'] })
    expect(check.token()).toBe('token-4')
  } finally {
    vi.useRealTimers()
  }
})

it('retries Apple service outages but caps automatic attempts', async () => {
  vi.useFakeTimers()
  try {
    const h = harness({
      native: {
        platform: 'ios',
        attest: async () => {
          throw Object.assign(new Error('Apple unavailable'), {
            code: 'ERR_APP_ATTEST_SERVER_UNAVAILABLE'
          })
        }
      }
    })
    const check = createAppAttestation(h.deps)
    check.start()
    await check.refresh()
    expect(check.status()).toBe('service failure ERR_APP_ATTEST_SERVER_UNAVAILABLE')
    expect(check.retrying()).toBe(true)
    for (const delay of [2000, 5000, 15000, 40000, 120000]) {
      h.advance(delay)
      await vi.advanceTimersByTimeAsync(delay)
    }
    expect(h.calls).toHaveLength(5)
    expect(check.retrying()).toBe(false)
    // Coming back to the app starts over, so the old failure stops showing.
    h.foreground()
    expect(check.retrying()).toBe(true)
  } finally {
    vi.useRealTimers()
  }
})

it.each(['{', '{}'])('classifies malformed challenge %s as a service error', async (body) => {
  vi.useFakeTimers()
  try {
    const h = harness({}, [new Response(body)])
    const check = createAppAttestation(h.deps)
    await check.refresh()
    expect(check.status()).toBe('service failure invalid_response')
  } finally {
    vi.useRealTimers()
  }
})

it('uses the stored token when a dial asks before start, and never attests over it', async () => {
  const h = harness({
    load: async () => ({ token: 'stored', expiresAt: Date.parse('2026-12-10T08:00:00Z') })
  })
  const check = createAppAttestation(h.deps)
  await check.refresh()
  expect(check.token()).toBe('stored')
  expect(h.calls).toHaveLength(0)
})

it('retries after a device proof that never answers', async () => {
  vi.useFakeTimers()
  try {
    let proofs = 0
    const h = harness({
      now: Date.now,
      native: {
        platform: 'ios',
        attest: () =>
          ++proofs === 1
            ? new Promise(() => {})
            : Promise.resolve({ keyId: 'a2V5', attestation: 'YXR0' })
      },
      fetch: async (input) =>
        String(input).endsWith('/challenge')
          ? Response.json({ challenge: 'c' })
          : Response.json({ token: 'late', expires_at: new Date(Date.now() + HOUR).toISOString() })
    })
    const check = createAppAttestation(h.deps)
    void check.refresh()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(check.status()).toBe('service failure proof_timeout')
    await vi.advanceTimersByTimeAsync(2_000)
    expect(check.token()).toBe('late')
  } finally {
    vi.useRealTimers()
  }
})

it('waits as long as the server asks, even when the app returns to the foreground', async () => {
  vi.useFakeTimers({ now: new Date('2026-12-09T10:00:00Z') })
  try {
    const h = harness({ now: Date.now }, [
      new Response(null, { status: 429, headers: { 'retry-after': '90' } })
    ])
    const check = createAppAttestation(h.deps)
    check.start()
    await check.refresh()
    await vi.advanceTimersByTimeAsync(30_000)
    h.foreground()
    await vi.advanceTimersByTimeAsync(59_000)
    expect(h.calls).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(check.token()).not.toBeNull()
  } finally {
    vi.useRealTimers()
  }
})
