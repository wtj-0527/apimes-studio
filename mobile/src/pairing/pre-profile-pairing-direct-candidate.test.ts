import { RelayOuterError } from '../../../src/shared/remote-runtime/relay/client/relay-e2ee-link'
import { PairingCodeRejectedError, racePairingCandidates } from './pairing-candidate-race'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { startPreProfilePairing } from './pre-profile-pairing-coordinator'
import {
  pairingOffer,
  pairingRelay
} from '../test-support/rpc-recording/fixtures/relay-pairing-fixtures'
import type { connect } from '../transport/rpc/direct-rpc-connect'
import type { connectMobileRelayForPairing } from './mobile-relay-physical-client'

vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }))
vi.mock('expo-crypto', () => ({
  getRandomBytes: (length: number) => new Uint8Array(length).fill(7),
  getRandomValues: <T extends Uint8Array>(array: T): T => array.fill(7)
}))
vi.mock('expo-constants', () => ({ default: {} }))
vi.mock('../host-credentials/pairing-keychain', () => ({
  deletePairingKeychainItem: vi.fn(),
  readPairingKeychainItem: vi.fn(),
  writePairingKeychainItem: vi.fn()
}))

type Events = string[]

function failingClient(path: string, events: Events) {
  return {
    sendRequest: vi.fn(async () => {
      events.push(`${path}-probe`)
      throw new Error(`${path} unreachable`)
    }),
    close: vi.fn()
  }
}

async function pair(args: {
  endpoint: string
  relay: boolean
  relayThrows?: boolean
}): Promise<{ events: Events; directClose: ReturnType<typeof vi.fn> | null }> {
  const events: Events = []
  let directClose: ReturnType<typeof vi.fn> | null = null
  const connectDirect = vi.fn(() => {
    events.push('direct-dial')
    const client = failingClient('direct', events)
    directClose = client.close
    return client
  })
  const connectRelay = vi.fn(() => {
    events.push('relay-dial')
    if (args.relayThrows) {
      throw new Error('relay socket constructor')
    }
    return failingClient('relay', events)
  })
  const attempt = startPreProfilePairing({
    offer: {
      v: 2,
      endpoint: args.endpoint,
      deviceToken: 'device-token-1',
      publicKeyB64: 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=',
      relay: args.relay ? pairingRelay() : undefined
    },
    timeoutMs: 5_000,
    dependencies: {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the race only sends status.get and closes.
      connectDirect: connectDirect as unknown as typeof connect,
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the race only sends status.get and closes.
      connectRelay: connectRelay as unknown as typeof connectMobileRelayForPairing,
      resolveInviteDirector: async () => pairingRelay(),
      resolveHostIdentity: async () => ({ id: 'host-1', name: 'Fixture host' }),
      saveJournal: async () => {},
      updateJournal: async () => {},
      clearJournal: async () => {},
      releaseJournal: () => {},
      recoverPendingJournal: async () => {},
      platform: 'ios'
    }
  })
  await attempt.result.catch(() => undefined)
  attempt.dispose()
  return { events, directClose }
}

describe('pairing direct candidate', () => {
  it('dials a Relay offer loopback endpoint only after Relay failed, for a simulator on the desktop', async () => {
    const { events } = await pair({ endpoint: 'ws://127.0.0.1:6800', relay: true })
    expect(events.filter((event) => event === 'direct-dial')).toHaveLength(1)
    expect(events.indexOf('direct-dial')).toBeGreaterThan(events.indexOf('relay-probe'))
  })

  it('never dials a Relay offer link-local endpoint', async () => {
    const { events } = await pair({ endpoint: 'ws://169.254.10.2:6800', relay: true })
    expect(events).not.toContain('direct-dial')
  })

  it('races a LAN endpoint with Relay, and dials loopback at once without Relay', async () => {
    const lan = await pair({ endpoint: 'ws://192.168.1.10:6800', relay: true })
    expect(lan.events.slice(0, 2)).toEqual(['direct-dial', 'relay-dial'])
    const simulator = await pair({ endpoint: 'ws://127.0.0.1:6800', relay: false })
    expect(simulator.events[0]).toBe('direct-dial')
  })

  it('closes a dialing direct candidate when the Relay candidate throws while starting', async () => {
    const { directClose } = await pair({
      endpoint: 'ws://192.168.1.10:6800',
      relay: true,
      relayThrows: true
    })
    expect(directClose).toHaveBeenCalled()
  })
})

describe.each(['ios', 'android'])('%s pairing with one stalled route', (platform) => {
  afterEach(() => {
    vi.useRealTimers()
  })

  function start(failure: RelayOuterError | 'unauthorized', timeoutMs: number) {
    vi.useFakeTimers()
    const stalled = () => {
      let close = () => {}
      return {
        sendRequest: () =>
          new Promise<never>((_, reject) => {
            close = () => reject(new Error('closed'))
          }),
        close: () => close()
      }
    }
    const refused = {
      close() {},
      async sendRequest() {
        return {
          id: 'probe',
          ok: false,
          error: { code: 'unauthorized', message: 'refused' }
        } as const
      }
    }
    return startPreProfilePairing({
      offer: pairingOffer(),
      timeoutMs,
      dependencies: {
        platform,
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: pairing uses only sendRequest and close.
        connectDirect: (() =>
          failure === 'unauthorized' ? refused : stalled()) as unknown as typeof connect,
        connectRelay: () =>
          failure === 'unauthorized'
            ? stalled()
            : {
                close() {},
                async sendRequest() {
                  throw failure
                }
              },
        resolveHostIdentity: async () => ({ id: 'host', name: 'Fixture' }),
        saveJournal: async () => {},
        releaseJournal: () => {},
        recoverPendingJournal: async () => {}
      }
    })
  }

  it.each([new RelayOuterError(4401, true), 'unauthorized'] as const)(
    'ends a refused race before the overall deadline',
    async (failure) => {
      const pairing = start(failure, 25000)
      const result = pairing.result.catch((error: unknown) => error)
      await vi.advanceTimersByTimeAsync(25000)
      expect(pairing.timedOut).toBe(false)
      expect(await result).toBeInstanceOf(PairingCodeRejectedError)
    }
  )

  it.each([new RelayOuterError(4401), new RelayOuterError(1006)])(
    'does not infer a revoked code from transport closure',
    async (failure) => {
      const pairing = start(failure, 500)
      const result = pairing.result.catch((error: unknown) => error)
      await vi.advanceTimersByTimeAsync(500)
      expect(await result).not.toBeInstanceOf(PairingCodeRejectedError)
      expect(pairing.relayUnavailable).toBe(true)
    }
  )

  it('retains refusal when the overall deadline cuts the grace period short', async () => {
    const result = start(new RelayOuterError(4401, true), 500).result.catch(
      (error: unknown) => error
    )
    await vi.advanceTimersByTimeAsync(500)
    expect(await result).toBeInstanceOf(PairingCodeRejectedError)
  })

  it.each([
    new RelayOuterError(4404),
    new RelayOuterError(4429, true),
    new RelayOuterError(4429, true, 'relay-daily-limit')
  ])('retains the relay verdict at timeout', async (failure) => {
    const result = start(failure, 500).result.catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(500)
    expect(await result).toBe(failure)
  })
})

it('accepts LAN success after the relay has rejected its own invite', async () => {
  vi.useFakeTimers()
  try {
    let answer = () => {}
    const result = racePairingCandidates([
      {
        path: 'relay',
        client: {
          close() {},
          async sendRequest() {
            throw new RelayOuterError(4401, true)
          }
        }
      },
      {
        path: 'direct',
        client: {
          close() {},
          sendRequest: () =>
            new Promise((resolve) => {
              answer = () => resolve({ id: 'probe', ok: true, result: {} })
            })
        }
      }
    ])
    await vi.advanceTimersByTimeAsync(2000)
    answer()
    await expect(result).resolves.toMatchObject({ path: 'direct' })
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    vi.useRealTimers()
  }
})
