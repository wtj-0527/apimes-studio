import { expect, it } from 'vitest'
import { readPosition, savePosition } from './desktop-position'

it('round-trips a drag on a left display and rejects malformed saved positions', () => {
  const data = new Map<string, string>()
  const storage = {
    setItem: (key: string, value: string) => data.set(key, value),
    getItem: (key: string) => data.get(key) ?? null
  }
  expect(readPosition(storage)).toBeNull()
  savePosition({ x: -780, y: 150 }, storage)
  expect(readPosition(storage)).toEqual({ x: -780, y: 150 })
  savePosition({ x: -1440, y: 200, side: 'left' }, storage)
  expect(readPosition(storage)).toEqual({ x: -1440, y: 200, side: 'left' })
  expect(readPosition({ getItem: () => '{"x":"-780","y":150}' })).toBeNull()
})
