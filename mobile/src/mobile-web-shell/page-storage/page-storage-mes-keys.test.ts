import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setMesUpstreamTestMode } from '../../../../src/shared/branding/mes-fork-mode'

// APIMes Studio keeps the keys pages read under apimes: like the rest of the phone's storage.
describe('page storage keys in APIMes Studio', () => {
  beforeEach(() => {
    setMesUpstreamTestMode(false)
    vi.resetModules()
  })
  afterEach(() => setMesUpstreamTestMode(true))

  it('allows only the apimes: names', async () => {
    const { isPageStorageKey, pageStorageKeysForRoute } = await import('./page-storage-keys')
    expect(isPageStorageKey('apimes:terminalTextScale')).toBe(true)
    expect(isPageStorageKey('apimes:pins:host-1')).toBe(true)
    expect(isPageStorageKey('orca:terminalTextScale')).toBe(false)
    expect(isPageStorageKey('orca:pins:host-1')).toBe(false)
    const keys = pageStorageKeysForRoute('host-1', '/h/host-1/session/wt-1')
    expect(keys).toContain('apimes:pins:host-1')
    expect(keys).toContain('apimes:terminalDrafts:host-1:wt-1')
    expect(keys.some((key) => key.startsWith('orca:'))).toBe(false)
  })
})
