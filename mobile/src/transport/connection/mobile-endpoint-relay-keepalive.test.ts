import { afterEach, expect, it, vi } from 'vitest'
import { MobileEndpointSupervisor } from './mobile-endpoint-supervisor'
import { RELAY_BACKGROUND_GRACE_MS } from '../relay/mobile-relay-background-grace'
import { setRelayKeepAliveEnabled } from './mobile-endpoint-relay-keepalive'
import {
  FakeLogicalClient,
  dependencies,
  host,
  relay
} from './mobile-endpoint-supervisor-test-fakes'

vi.mock('../../host-credentials/pairing-keychain', () => ({
  deletePairingKeychainItem: vi.fn(),
  readPairingKeychainItem: vi.fn(),
  writePairingKeychainItem: vi.fn()
}))
vi.mock('react-native', () => ({ Platform: { OS: 'android' } }))

afterEach(() => {
  setRelayKeepAliveEnabled(false)
  vi.useRealTimers()
})

async function backgroundPastGrace(keepAlive: boolean) {
  vi.useFakeTimers()
  setRelayKeepAliveEnabled(keepAlive)
  const logical = new FakeLogicalClient('connected', 'relay')
  const supervisor = new MobileEndpointSupervisor(
    logical,
    host.id,
    relay,
    dependencies({ directUnavailable: true })
  )
  await supervisor.start()
  supervisor.setForeground(false)
  await vi.advanceTimersByTimeAsync(RELAY_BACKGROUND_GRACE_MS + 1)
  supervisor.stop()
  return logical.suspendActiveSession
}

it('suspends a backgrounded Relay after the grace window by default', async () => {
  expect(await backgroundPastGrace(false)).toHaveBeenCalledOnce()
})

it('keeps a backgrounded Relay connected while keep-alive is enabled', async () => {
  expect(await backgroundPastGrace(true)).not.toHaveBeenCalled()
})
