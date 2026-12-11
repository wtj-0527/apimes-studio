import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setMesUpstreamTestMode } from '../../../src/shared/branding/mes-fork-mode'

const keychain = new Map<string, string>()
const itemName = (key: string, options?: { keychainService?: string }) =>
  `${options?.keychainService ?? 'default'}|${key}`

vi.mock('@react-native-async-storage/async-storage', () => {
  const values = new Map<string, string>()
  return {
    default: {
      values,
      getItem: vi.fn(async (key: string) => values.get(key) ?? null),
      setItem: vi.fn(async (key: string, value: string) => void values.set(key, value)),
      removeItem: vi.fn(async (key: string) => void values.delete(key))
    }
  }
})

vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 1,
  getItemAsync: vi.fn(
    async (key: string, options?: { keychainService?: string }) =>
      keychain.get(itemName(key, options)) ?? null
  ),
  setItemAsync: vi.fn(
    async (key: string, value: string, options?: { keychainService?: string }) =>
      void keychain.set(itemName(key, options), value)
  ),
  deleteItemAsync: vi.fn(
    async (key: string, options?: { keychainService?: string }) =>
      void keychain.delete(itemName(key, options))
  )
}))

vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }))

function memoryStorage(initial: Record<string, string>) {
  const values = new Map(Object.entries(initial))
  return {
    values,
    getItem: async (key: string) => values.get(key) ?? null,
    setItem: async (key: string, value: string) => void values.set(key, value),
    removeItem: async (key: string) => void values.delete(key),
    mergeItem: async () => {},
    clear: async () => values.clear(),
    getAllKeys: async () => [...values.keys()],
    multiGet: async (keys: readonly string[]) =>
      keys.map((key): [string, string | null] => [key, values.get(key) ?? null]),
    multiSet: async (pairs: readonly (readonly [string, string])[]) => {
      for (const [key, value] of pairs) {
        values.set(key, value)
      }
    },
    multiRemove: async (keys: readonly string[]) => {
      for (const key of keys) {
        values.delete(key)
      }
    },
    multiMerge: async () => {}
  }
}

describe('storage written before the rename', () => {
  beforeEach(() => {
    setMesUpstreamTestMode(false)
    vi.resetModules()
    keychain.clear()
  })
  afterEach(() => setMesUpstreamTestMode(true))

  it('moves app keys before the first read, leaving page keys and newer values alone', async () => {
    const { installLegacyStorageMigration } = await import('./legacy-storage-migration')
    const storage = memoryStorage({
      'orca:hosts': '[old hosts]',
      'orca.bots.chatFolds': '{}',
      'orca:uiLanguage': 'en',
      'apimes:uiLanguage': 'zh',
      'orca:terminalTextScale': '1.2',
      'orca:pins:host-1': '[]',
      unrelated: 'x'
    })
    installLegacyStorageMigration(storage)
    expect(await storage.getItem('apimes:hosts')).toBe('[old hosts]')
    expect([...storage.values.entries()].sort()).toEqual(
      [
        ['apimes.bots.chatFolds', '{}'],
        ['apimes:hosts', '[old hosts]'],
        ['apimes:uiLanguage', 'zh'],
        ['orca:pins:host-1', '[]'],
        ['orca:terminalTextScale', '1.2'],
        ['unrelated', 'x']
      ].sort()
    )
  })

  it('names keys after APIMes Studio', async () => {
    const { appItem, appKey, legacyStorageName } = await import('./app-storage-names')
    expect(appKey('hosts')).toBe('apimes:hosts')
    expect(appItem('host-token.h1')).toBe('apimes.host-token.h1')
    expect(legacyStorageName('apimes.host-token.h1')).toBe('orca.host-token.h1')
    expect(legacyStorageName('apimes:hosts')).toBe('orca:hosts')
    expect(legacyStorageName('other')).toBeNull()
  })

  it('reads a keychain item stored under the old name and moves it', async () => {
    const keychainModule = await import('../host-credentials/pairing-keychain')
    keychain.set('default|orca.host-token.h1', 'secret')
    expect(await keychainModule.readPairingKeychainItem('apimes.host-token.h1')).toBe('secret')
    expect(keychain.get('default|apimes.host-token.h1')).toBe('secret')
    expect(keychain.has('default|orca.host-token.h1')).toBe(false)
    keychain.set('default|orca.host-token.h2', 'other')
    await keychainModule.deletePairingKeychainItem('apimes.host-token.h2')
    expect(keychain.has('default|orca.host-token.h2')).toBe(false)
  })
})
