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
})
