import { expect, it } from 'vitest'
import {
  currentPath,
  networkSummary,
  latestForPair,
  pairingKey,
  type NetworkStatus
} from './home-network'
import type { P2pDiagnosticsRecord } from '../diagnostics/p2p/p2p-diagnostics-records'
import { createStableLogicalRpcClient } from '../transport/connection/stable-logical-rpc-client'
import { FakeSession } from '../transport/connection/mobile-endpoint-supervisor-test-fakes'

it('does not carry the previous session through reconnect or override the selected host', () => {
  const rows = [
    { id: 'a', status: currentPath('connected', 'relay') },
    { id: 'b', status: currentPath('connected', 'lan') }
  ]
  expect(networkSummary(rows, null, 'empty')).toBe('relay')
  expect(networkSummary(rows, 'b', 'empty')).toBe('direct')
  rows[0]!.status = currentPath('reconnecting', 'relay')
  expect(networkSummary(rows, 'a', 'empty')).toBe('reconnecting')
  expect(networkSummary(rows, null, 'empty')).toBe('direct')
  // All: one shared route shows itself, mixed routes follow p2p > relay > LAN, no link is never LAN.
  const all = (...statuses: NetworkStatus[]) =>
    networkSummary(
      statuses.map((status, index) => ({ id: String(index), status })),
      null,
      'unknown'
    )
  expect(all('relay', 'relay')).toBe('relay')
  expect(all('direct', 'direct')).toBe('direct')
  expect(all('direct', 'relay')).toBe('relay')
  expect(all('relay', 'p2p')).toBe('p2p')
  expect(all('connecting', 'direct')).toBe('direct')
  expect(all('connecting', 'offline')).toBe('connecting')
  expect(all('offline', 'offline')).toBe('offline')
  expect(currentPath('connected', undefined)).toBe('unknown')
  expect(currentPath('disconnected', 'lan')).toBe('offline')
})

it('isolates the latest test by pairing and ignores unscoped legacy successes', () => {
  const key = pairingKey({ id: 'a', publicKeyB64: 'first' })
  const other = pairingKey({ id: 'a', publicKeyB64: 'replacement' })
  const base: P2pDiagnosticsRecord = {
    at: 1,
    trigger: 'manual',
    network: 'wifi',
    phoneNat: null,
    desktopNat: null,
    ok: true
  }
  const history = [{ ...base, pairingKey: key, ok: false }, { ...base, pairingKey: other }, base]
  expect(latestForPair(history, key)?.ok).toBe(false)
  expect(latestForPair(history, pairingKey({ id: 'b', publicKeyB64: 'first' }))).toBeUndefined()
})

it('reports the live relay until a replacement authenticates', async () => {
  const client = createStableLogicalRpcClient(new FakeSession('connected'), 'relay')
  const direct = new FakeSession('handshaking')
  const migration = client.migrateTo(direct, 'lan')
  const status = () => currentPath(client.getState(), client.getActivePath())
  expect(status()).toBe('relay')
  direct.publishState('connected')
  await migration
  expect(status()).toBe('direct')
  client.close()
})
