import { afterEach, expect, it, vi } from 'vitest'
import { RelayOuterError } from '../../../src/shared/remote-runtime/relay/client/relay-e2ee-link'
import { createAppAttestation, type AttestationNative } from '../app-attestation/app-attestation'
import { currentAppToken, setAppTokenSource } from '../app-attestation/app-token-source'
import { pairingJournal } from '../test-support/rpc-recording/fixtures/relay-pairing-fixtures'
import { relayHostReachabilityForFailure } from '../transport/relay/relay-host-reachability-latch'
import { canRetryPairing } from './pairing-failure-message'
import { createRecoveringPairingRelayCandidate } from './pairing-relay-candidate'

afterEach(() => {
  setAppTokenSource(null)
  vi.useRealTimers()
})

const refusal = new RelayOuterError(4429, true, 'app-attestation-required')

function candidate(dials: (string | null)[], rejectAll = false) {
  return createRecoveringPairingRelayCandidate({
    journal: pairingJournal(() => 'a'.repeat(43)),
    now: Date.now,
    connect() {
      const token = currentAppToken()
      dials.push(token)
      return {
        close() {},
        async sendRequest() {
          if (!token || rejectAll) {
            throw refusal
          }
          return { ok: true, id: 'probe', result: {} }
        }
      }
    },
    resolveDirector: async (relay) => relay,
    persistMove: async () => {}
  })
}

const platforms: AttestationNative[] = [
  { platform: 'ios', attest: async () => ({ keyId: 'key', attestation: 'proof' }) },
  { platform: 'android', attest: async () => ['leaf', 'root'] }
]
it.each(platforms)(
  'joins startup on $platform and dials synchronously once verified',
  async (native) => {
    const dials: (string | null)[] = []
    let challenges = 0
    const check = createAppAttestation({
      native,
      appVersion: '0.0.6',
      now: Date.now,
      load: async () => null,
      save: async () => {},
      subscribeForeground: () => () => {},
      fetch: async (url) =>
        String(url).endsWith('/challenge')
          ? Response.json({ challenge: String(++challenges) })
          : Response.json({
              token: 'verified',
              expires_at: new Date(Date.now() + 86400000).toISOString()
            })
    })
    setAppTokenSource(check)
    check.start()
    const first = candidate(dials).sendRequest('status.get')
    expect(dials).toEqual([])
    await expect(first).resolves.toMatchObject({ ok: true })
    candidate(dials).close()
    expect(dials).toEqual(['verified', 'verified'])
    expect(challenges).toBe(1)
  }
)

it('bounds the initial wait and spends only one extra reservation after verification', async () => {
  vi.useFakeTimers()
  const dials: (string | null)[] = []
  let token: string | null = null
  setAppTokenSource({
    token: () => token,
    refresh: async (force) => {
      if (force) {
        token = 'new'
      } else {
        await new Promise<void>(() => {})
      }
    }
  })
  const result = candidate(dials, true)
    .sendRequest('status.get')
    .catch((error: unknown) => error)
  await vi.advanceTimersByTimeAsync(6000)
  expect(dials).toEqual([null])
  await vi.advanceTimersByTimeAsync(2249)
  expect(dials).toEqual([null])
  await vi.advanceTimersByTimeAsync(1)
  expect(await result).toBe(refusal)
  expect(dials).toEqual([null, 'new'])
})

it.each([
  ['device failure ERR_KEY_ATTESTATION', 'app-check-rejected', false],
  ['device failure ERR_APP_ATTEST', 'app-check-rejected', false],
  ['service failure invalid_response', 'app-check-temporary', true],
  ['service failure 400 challenge_expired', 'app-check-temporary', true],
  ['service failure ERR_APP_ATTEST_SERVER_UNAVAILABLE', 'app-check-temporary', true],
  ['rejected 403', 'app-check-rejected', false],
  ['rejected 426', 'app-update-required', false],
  ['network failure', 'app-check-offline', true]
] as const)(
  'shares the %s verdict without redialing unverified',
  async (status, verdict, retry) => {
    setAppTokenSource({ token: () => null, refresh: () => {}, status: () => status })
    const dials: (string | null)[] = []
    await expect(candidate(dials).sendRequest('status.get')).rejects.toBe(refusal)
    expect(dials).toEqual([null])
    expect(relayHostReachabilityForFailure(refusal)).toBe(verdict)
    expect(canRetryPairing(refusal)).toBe(retry)
  }
)

it('does not dial after the parallel direct route wins', async () => {
  const dials: (string | null)[] = []
  const pending = Promise.withResolvers<void>()
  setAppTokenSource({ token: () => null, refresh: () => pending.promise })
  const relay = candidate(dials)
  const result = relay.sendRequest('status.get')
  relay.close()
  pending.resolve()
  await expect(result).rejects.toThrow('cancelled')
  expect(dials).toEqual([])
})

it('does not spend a second invite for a still valid token', async () => {
  setAppTokenSource({ token: () => 'valid', refresh: () => {} })
  const dials: (string | null)[] = []
  await expect(candidate(dials, true).sendRequest('status.get')).rejects.toBe(refusal)
  expect(dials).toEqual(['valid'])
})
