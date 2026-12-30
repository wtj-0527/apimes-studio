import { RelayOuterError } from '../../../../src/shared/remote-runtime/relay/client/relay-e2ee-link'
import { createAppAttestation } from '../../app-attestation/app-attestation'
import { LogicalClientConnectionPath } from '../connection/logical-client-connection-path'
import { RelayReconnectController } from '../relay/mobile-relay-reconnect-controller'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setAppTokenSource } from '../../app-attestation/app-token-source'
import { createMobileRelayClientPlatform } from './mobile-relay-client-platform'

function dial(
  upgradeHeaders: Record<string, string> | undefined
): Record<string, string> | undefined {
  let sent: Record<string, string> | undefined
  const platform = createMobileRelayClientPlatform((_url, headers) => {
    sent = headers
    return new WebSocket('ws://127.0.0.1:9')
  })
  platform.createSocket(
    'wss://relay.example/phone',
    { onOpen: () => {}, onMessage: () => {}, onError: () => {}, onClose: () => {} },
    upgradeHeaders
  )
  return sent
}

describe('mobile relay client platform (APIMes Studio headers)', () => {
  afterEach(() => setAppTokenSource(null))

  it('sends the app token and the install id with the upgrade headers', () => {
    setAppTokenSource({
      token: () => 'app-token',
      refresh: () => {},
      installId: () => 'install-id-0123456789abcdef'
    })
    expect(dial({ authorization: 'Bearer x' })).toEqual({
      authorization: 'Bearer x',
      'x-apimes-app-token': 'app-token',
      'x-apimes-phone-install': 'install-id-0123456789abcdef'
    })
  })

  it('leaves out what it does not have yet', () => {
    let refreshed = 0
    setAppTokenSource({ token: () => null, refresh: () => void refreshed++ })
    expect(dial({ authorization: 'Bearer x' })).toEqual({ authorization: 'Bearer x' })
    expect(refreshed).toBe(1)
    expect(dial(undefined)).toBeUndefined()
  })
})

it('automatically redials a paired host with the recovered token without calling the check failed', async () => {
  vi.useFakeTimers()
  try {
    let connected = false
    const path = new LogicalClientConnectionPath(() => connected)
    let online = false
    const check = createAppAttestation({
      native: { platform: 'android', attest: async () => ['leaf'] },
      appVersion: '0.0.6',
      now: Date.now,
      load: async () => null,
      save: async () => {},
      subscribeForeground: () => () => {},
      fetch: async (url) => {
        if (!online) {
          throw new Error('offline')
        }
        return String(url).endsWith('/challenge')
          ? Response.json({ challenge: 'fresh' })
          : Response.json({
              token: 'verified',
              expires_at: new Date(Date.now() + 86400000).toISOString()
            })
      }
    })
    setAppTokenSource(check)
    await check.refresh()
    const reconnect: RelayReconnectController = new RelayReconnectController(
      {
        now: Date.now,
        randomBytes: () => new Uint8Array([255, 255]),
        setTimer: (handler, ms) => setTimeout(handler, ms),
        clearTimer: clearTimeout
      },
      () => {
        if (reconnect.deferral() !== null) {
          return
        }
        if (dial({ authorization: 'Bearer x' })?.['x-apimes-app-token'] === 'verified') {
          connected = true
          reconnect.setActiveSession({ getFailure: () => null, notifyForeground: () => {} })
        } else {
          reconnect.registerFailure(refusal)
        }
      }
    )
    reconnect.reportRecoveryTo({
      setRelayHostReachability: (value) => path.setRelayHostReachability(value),
      setRecoveryAttempt: (value) => path.setRecoveryAttempt(value),
      setPairingRejected: (value) => path.setPairingRejected(value),
      noteRelayRefusal: () => path.noteRelayRefusal()
    })
    const refusal = new RelayOuterError(4429, true, 'app-attestation-required')
    reconnect.registerFailure(refusal)
    expect(path.getRelayHostReachability()).toBe('connecting')
    expect(path.holdsSteadyVerdict()).toBe(false)
    online = true
    await vi.advanceTimersByTimeAsync(30_000)
    expect(check.token()).toBe('verified')
    expect(connected).toBe(true)
    expect(path.getRelayHostReachability()).toBe('connecting')
    expect(path.holdsSteadyVerdict()).toBe(false)
  } finally {
    setAppTokenSource(null)
    vi.useRealTimers()
  }
})
