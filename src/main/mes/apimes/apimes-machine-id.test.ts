import { expect, it } from 'vitest'
import { apimesMachineId } from './apimes-machine-id'

it('sends a salted digest of the OS machine id, never the id itself', () => {
  const id = apimesMachineId(() => '0123456789abcdef0123456789abcdef')
  expect(id).toMatch(/^[a-f0-9]{64}$/)
  expect(id).not.toContain('0123456789abcdef')
  // Stable across reinstalls: the same machine id gives the same digest.
  expect(apimesMachineId(() => '0123456789abcdef0123456789abcdef')).toBe(id)
  expect(apimesMachineId(() => 'win32-machine-guid:other')).not.toBe(id)
})

it('reports nothing when the OS has no usable machine id', () => {
  expect(apimesMachineId(() => null)).toBeNull()
})
