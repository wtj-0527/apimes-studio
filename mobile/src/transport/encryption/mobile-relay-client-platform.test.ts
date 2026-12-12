import { afterEach, describe, expect, it } from 'vitest'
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
