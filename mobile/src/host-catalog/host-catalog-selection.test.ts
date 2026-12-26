import { expect, it } from 'vitest'
import { sortHostsForDisplay } from './host-catalog-selection'

it('orders connection tiers by recency and preserves input order for ties', () => {
  const hosts = [
    { id: 'down', lastConnected: 9 },
    { id: 'retry', lastConnected: 3 },
    { id: 'auth', lastConnected: 10 },
    { id: 'old', lastConnected: 1 },
    { id: 'new', lastConnected: 2 },
    { id: 'dial', lastConnected: 3 },
    { id: 'handshake', lastConnected: 4 },
    { id: 'missing', lastConnected: 8, credentialStatus: 'missing' as const },
    { id: 'offline', lastConnected: 7 }
  ]
  const ordered = sortHostsForDisplay(
    hosts,
    {
      down: 'disconnected',
      retry: 'reconnecting',
      auth: 'auth-failed',
      old: 'connected',
      new: 'connected',
      dial: 'connecting',
      handshake: 'handshaking',
      missing: 'connected',
      offline: 'reconnecting'
    },
    new Set(['offline'])
  )
  expect(ordered.map((h) => h.id)).toEqual([
    'new',
    'old',
    'handshake',
    'retry',
    'dial',
    'auth',
    'down',
    'missing',
    'offline'
  ])
})
