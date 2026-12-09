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
