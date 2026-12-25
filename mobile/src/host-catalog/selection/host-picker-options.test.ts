import { expect, it } from 'vitest'
import { hostPickerOptions } from './use-connected-host-picker'

it('distinguishes identical names without exposing endpoints or identifiers', () => {
  const hosts = ['secret-a', 'secret-b', 'secret-c'].map((id, index) => ({
    id,
    name: 'Atlas',
    endpoint: 'ws://192.168.1.25:7788',
    lastKnownHostPlatform: index === 0 ? ('darwin' as const) : ('linux' as const),
    deviceToken: '',
    publicKeyB64: '',
    lastConnected: 0
  }))
  const options = hostPickerOptions((_, fallback) => fallback, hosts, {
    'secret-a': { path: 'relay' }
  })
  const direct = hostPickerOptions((_, fallback) => fallback, hosts, {
    'secret-a': { path: 'lan' }
  })
  expect(options[0].subtitle).not.toBe(direct[0].subtitle)
  const labels = options.map((option) => [option.label, option.subtitle])
  expect(new Set(labels.map(([, subtitle]) => subtitle)).size).toBe(3)
  expect(labels[0][1]).toContain('macOS')
  expect(JSON.stringify(labels)).not.toMatch(/192\.168|7788|secret-/)
})
