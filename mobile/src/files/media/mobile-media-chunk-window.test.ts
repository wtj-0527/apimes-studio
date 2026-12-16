import { describe, expect, it } from 'vitest'
import { readChunksInWindow } from './mobile-media-chunk-window'

type Pending = { offset: number; length: number; resolve: (bytes: Uint8Array) => void }

describe('readChunksInWindow', () => {
  it('delivers the file in order with at most `window` reads in flight, filling short reads', async () => {
    const file = Uint8Array.from({ length: 1000 }, (_, i) => i % 251)
    const pending: Pending[] = []
    let peak = 0
    const delivered: number[] = []
    const done = readChunksInWindow({
      size: file.byteLength,
      signal: new AbortController().signal,
      chunkBytes: 128,
      window: 3,
      readChunk: (offset, length) =>
        new Promise((resolve) => {
          pending.push({ offset, length, resolve })
          peak = Math.max(peak, pending.length)
        }),
      onBytes: (bytes) => delivered.push(...bytes)
    })
    let finished = false
    void done.then(() => (finished = true))
    while (!finished) {
      await Promise.resolve()
      // Answer the newest read first; a full chunk's first read comes back short.
      const next = pending.pop()
      if (next) {
        const n = next.length === 128 ? 100 : next.length
        next.resolve(file.slice(next.offset, next.offset + n))
      }
      await new Promise<void>((resolve) => queueMicrotask(resolve))
    }
    await done
    expect(Uint8Array.from(delivered)).toEqual(file)
    expect(peak).toBe(3)
  })

  it('rejects when a read fails and stops issuing new reads', async () => {
    const offsets: number[] = []
    await expect(
      readChunksInWindow({
        size: 1000,
        signal: new AbortController().signal,
        chunkBytes: 100,
        window: 2,
        readChunk: async (offset, length) => {
          offsets.push(offset)
          if (offset === 100) {
            throw new Error('boom')
          }
          return new Uint8Array(length)
        },
        onBytes: () => {}
      })
    ).rejects.toThrow('boom')
    expect(Math.max(...offsets)).toBeLessThan(400)
  })
})
