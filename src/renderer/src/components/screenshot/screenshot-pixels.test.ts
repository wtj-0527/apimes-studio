import { describe, expect, it } from 'vitest'
import { selectionPixels } from './screenshot-geometry'
import { pixelate } from './screenshot-mosaic'

describe('pixelate', () => {
  it('leaves one flat colour per block, the partial ones at the edges included', () => {
    const [width, height, block] = [30, 20, 12]
    const data = new Uint8ClampedArray(width * height * 4)
    for (let i = 0; i < data.length; i += 1) {
      // Black text-like stripes on white: every block mixes both.
      data[i] = i % 4 === 3 ? 255 : Math.floor(i / 4) % 3 === 0 ? 0 : 255
    }
    pixelate(data, width, height, block, 'seed')
    const colors = new Map<string, Set<string>>()
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const key = `${Math.floor(x / block)},${Math.floor(y / block)}`
        const i = (y * width + x) * 4
        const seen = colors.get(key) ?? new Set()
        seen.add(data.subarray(i, i + 4).join())
        colors.set(key, seen)
      }
    }
    expect(colors.size).toBe(6)
    expect([...colors.values()].every((seen) => seen.size === 1)).toBe(true)
    expect(data.includes(0)).toBe(false)
  })

  it('does not repeat the plain average, which could be matched back to known text', () => {
    const flat = (seed: string): number => {
      const data = new Uint8ClampedArray(12 * 12 * 4).fill(128)
      pixelate(data, 12, 12, 12, seed)
      return data[0]
    }
    expect(new Set(['a', 'b', 'c', 'd', 'e', 'f'].map(flat)).size).toBeGreaterThan(2)
  })
})

describe('selectionPixels', () => {
  it('maps a region to the display’s own pixels at whole and fractional scales', () => {
    const screen = { width: 1536, height: 864 }
    const rect = { x: 100, y: 50.4, width: 300.4, height: 200 }
    expect(selectionPixels(rect, screen, { width: 1536, height: 864 })).toEqual({
      x: 100,
      y: 50,
      width: 300,
      height: 200
    })
    expect(selectionPixels(rect, screen, { width: 1920, height: 1080 })).toEqual({
      x: 125,
      y: 63,
      width: 376,
      height: 250
    })
    expect(
      selectionPixels({ x: 0, y: 0, ...screen }, screen, { width: 3072, height: 1728 })
    ).toEqual({ x: 0, y: 0, width: 3072, height: 1728 })
  })
})
