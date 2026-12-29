/** A small seeded generator, so repainting the same mosaic keeps the same grain. */
function seededNoise(seed: string): () => number {
  let state = 0x811c9dc5
  for (let i = 0; i < seed.length; i += 1) {
    state = Math.imul(state ^ seed.charCodeAt(i), 0x01000193)
  }
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 0x1_0000_0000
  }
}

// Plain averages can be matched back to known text; an unknown offset per block breaks the match.
const NOISE = 24

/** Overwrites RGBA `data` with one flat colour per block, so no original pixel is left in it. */
export function pixelate(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  block: number,
  seed: string
): void {
  const noise = seededNoise(seed)
  for (let top = 0; top < height; top += block) {
    const bottom = Math.min(height, top + block)
    for (let left = 0; left < width; left += block) {
      const right = Math.min(width, left + block)
      const sum = [0, 0, 0]
      for (let y = top; y < bottom; y += 1) {
        for (let i = (y * width + left) * 4, end = (y * width + right) * 4; i < end; i += 4) {
          sum[0] += data[i]
          sum[1] += data[i + 1]
          sum[2] += data[i + 2]
        }
      }
      const count = (bottom - top) * (right - left)
      const color = sum.map((total) => total / count + (noise() - 0.5) * NOISE)
      for (let y = top; y < bottom; y += 1) {
        for (let i = (y * width + left) * 4, end = (y * width + right) * 4; i < end; i += 4) {
          data[i] = color[0]
          data[i + 1] = color[1]
          data[i + 2] = color[2]
          data[i + 3] = 255
        }
      }
    }
  }
}
