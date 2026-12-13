import { afterEach, describe, expect, it, vi } from 'vitest'

const forkMode = vi.hoisted(() => ({ active: true }))
vi.mock('../../../../shared/branding/apimes-fork-mode', () => ({
  isApimesForkActive: () => forkMode.active
}))

import { BUNDLED_PET, BUNDLED_PETS } from './pet-models'

afterEach(() => {
  forkMode.active = true
})

describe('APIMes bundled pets', () => {
  it('shows the APIMes pets under the upstream ids, Momo first', () => {
    expect(BUNDLED_PETS.map((pet) => pet.label)).toEqual(['Momo', 'Lumi', 'Hexo'])
    expect(BUNDLED_PET.url).toContain('apimes-momo')
    expect(BUNDLED_PETS.every((pet) => pet.url.includes('apimes-'))).toBe(true)
  })

  it('leaves upstream on its own pets', () => {
    forkMode.active = false
    expect(BUNDLED_PETS.map((pet) => pet.label)).toEqual(['Claudino', 'OpenCode', 'Gremlin'])
    expect(BUNDLED_PET.url).not.toContain('apimes-')
  })
})
