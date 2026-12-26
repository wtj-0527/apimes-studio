import { expect, it, vi } from 'vitest'
import { startHostRoutes } from './host-route-controller'
import { createStableLogicalRpcClient } from './stable-logical-rpc-client'
import { FakeSession, host } from './mobile-endpoint-supervisor-test-fakes'
import { loadRoutes, saveRoutes } from './route-settings'

const routes = vi.hoisted(() => {
  const dials: string[] = []
  return {
    saved: { endpoint: 'ws://100.101.1.2:6768', directEndpointOrigin: 'host' as const },
    dials
  }
})
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: { getItem: async () => null, setItem: async () => {} }
}))
vi.mock('../../diagnostics/p2p/PeerSessions', () => ({ upgradePeer: async () => {} }))
vi.mock('../../host-catalog/host-store', () => ({ peekHosts: () => null }))
vi.mock('./mobile-endpoint-lifecycle', () => ({
  openHostDirect: (_host: unknown, endpoint: string) => {
    routes.dials.push(endpoint)
    return new FakeSession('connecting')
  },
  startMobileEndpointLifecycle: () => ({
    savedDirectEndpoint: () => routes.saved,
    setForeground() {},
    stop() {}
  })
}))

it('redials the saved LAN after peer loss and rechecks eligibility on route changes', async () => {
  await loadRoutes()
  const client = createStableLogicalRpcClient(new FakeSession('disconnected'), 'tailscale')
  const controller = startHostRoutes(client, { ...host, ...routes.saved }, () => {})
  try {
    expect(client.getActivePath()).toBe('tailscale')
    const peer = new FakeSession('connected')
    await client.migrateTo(peer, 'p2p')
    routes.saved.endpoint = host.endpoint
    peer.publishState('disconnected')
    expect(client.getActivePath()).toBe('lan')
    expect(routes.dials.at(-1)).toBe(host.endpoint)
    await saveRoutes({ direct: false, relay: true, p2p: true })
    routes.saved.endpoint = 'ws://127.0.0.1:6768'
    await saveRoutes({ direct: true, relay: true, p2p: true })
    expect(routes.dials).toHaveLength(2)
    expect(client.getState()).toBe('reconnecting')
  } finally {
    controller.stop()
    client.close()
  }
})
