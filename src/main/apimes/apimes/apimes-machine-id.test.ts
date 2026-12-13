import { expect, it } from 'vitest'
import { apimesMachineId } from './apimes-machine-id'

const ID = '0123456789abcdef0123456789abcdef'

it('sends a salted digest of the OS machine id, never the id itself', async () => {
  const id = await apimesMachineId(async () => ID)
  expect(id).toMatch(/^[a-f0-9]{64}$/)
  expect(id).not.toContain('0123456789abcdef')
  // Stable across reinstalls: the same machine id gives the same digest.
  expect(await apimesMachineId(async () => ID)).toBe(id)
  expect(await apimesMachineId(async () => 'win32-machine-guid:other')).not.toBe(id)
})

it('reports nothing when the OS has no usable machine id', async () => {
  expect(await apimesMachineId(async () => null)).toBeNull()
})
