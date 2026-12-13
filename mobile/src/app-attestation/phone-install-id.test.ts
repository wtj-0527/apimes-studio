import { describe, expect, it } from 'vitest'
import { createPhoneInstallId } from './phone-install-id'

function bytes(seed: number): (length: number) => Uint8Array {
  return (length) => Uint8Array.from({ length }, (_, i) => (seed + i * 7) & 255)
}

describe('phone install id', () => {
  it('creates one id, stores it, and keeps it', async () => {
    let stored: string | null = null
    const ids = createPhoneInstallId({
      load: async () => stored,
      save: async (id) => {
        stored = id
      },
      randomBytes: bytes(1)
    })
    expect(ids.current()).toBeNull()
    const [a, b] = await Promise.all([ids.ensure(), ids.ensure()])
    expect(a).toBe(b)
    expect(a).toMatch(/^[A-Za-z0-9_-]{32}$/)
    expect(stored).toBe(a)
    expect(ids.current()).toBe(a)
    // The next launch reads the same id back.
    const again = createPhoneInstallId({
      load: async () => stored,
      save: async () => undefined,
      randomBytes: bytes(9)
    })
    expect(await again.ensure()).toBe(a)
  })

  it('replaces an unreadable stored value and survives storage errors', async () => {
    const saved: string[] = []
    const ids = createPhoneInstallId({
      load: async () => 'not valid!',
      save: async (id) => {
        saved.push(id)
      },
      randomBytes: bytes(3)
    })
    const id = await ids.ensure()
    expect(saved).toEqual([id])
    const failing = createPhoneInstallId({
      load: () => Promise.reject(new Error('keychain locked')),
      save: () => Promise.reject(new Error('keychain locked')),
      randomBytes: bytes(5)
    })
    expect(await failing.ensure()).toMatch(/^[A-Za-z0-9_-]{32}$/)
  })

  it('uses the platform id that survives a reinstall over a stored random one', async () => {
    const STABLE = 'q2Zx3k9H0vYc5bP7mN1sT4wE8rU6aL2dF0gJ3hK5iO8'
    let stored: string | null = 'oldRandomInstallIdFromBeforeTheFix0'
    const ids = createPhoneInstallId({
      load: async () => stored,
      save: async (id) => {
        stored = id
      },
      randomBytes: bytes(5),
      stable: () => STABLE
    })
    expect(await ids.ensure()).toBe(STABLE)
    expect(stored).toBe(STABLE)
    // A reinstall wipes SecureStore; the platform id comes back the same.
    const reinstalled = createPhoneInstallId({
      load: async () => null,
      save: async () => undefined,
      randomBytes: bytes(11),
      stable: () => STABLE
    })
    expect(await reinstalled.ensure()).toBe(STABLE)
  })

  it('falls back to the stored id when the platform id is missing, malformed or throws', async () => {
    for (const stable of [
      () => null,
      () => 'short',
      () => {
        throw new Error('no context')
      }
    ]) {
      const ids = createPhoneInstallId({
        load: async () => 'storedRandomInstallIdThatIsValid00',
        save: async () => undefined,
        randomBytes: bytes(2),
        stable
      })
      expect(await ids.ensure()).toBe('storedRandomInstallIdThatIsValid00')
    }
  })
})
