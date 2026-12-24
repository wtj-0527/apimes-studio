type ChunkWindowOptions = {
  start?: number
  size: number
  signal: AbortSignal
  /** Resolves with 1..length bytes read at offset. */
  readChunk: (offset: number, length: number) => Promise<Uint8Array>
  /** Called in file order; end is the offset just past bytes. */
  onBytes: (bytes: Uint8Array, end: number) => void
  chunkBytes: number
  window: number
}

/**
 * Reads [start, size) with up to `window` chunk requests in flight and hands the bytes over in file
 * order, so throughput tracks bandwidth instead of one chunk per round trip.
 */
export async function readChunksInWindow(options: ChunkWindowOptions): Promise<void> {
  const { size, signal, chunkBytes, window } = options
  const inFlight = new Map<number, Promise<Uint8Array[]>>()
  let nextStart = options.start ?? 0
  if (!Number.isSafeInteger(nextStart) || nextStart < 0 || nextStart > size) {
    throw new RangeError('Invalid download offset')
  }
  let delivered = nextStart

  const readRange = async (offset: number, length: number): Promise<Uint8Array[]> => {
    const pieces: Uint8Array[] = []
    let read = 0
    // A short read is legal; the rest of this range follows it, one request at a time.
    while (read < length) {
      const bytes = await options.readChunk(offset + read, length - read)
      if (bytes.byteLength === 0 || bytes.byteLength > length - read) {
        throw new Error('File changed during download. Retry the preview')
      }
      pieces.push(bytes)
      read += bytes.byteLength
    }
    return pieces
  }

  const fill = () => {
    while (nextStart < size && inFlight.size < window) {
      const length = Math.min(chunkBytes, size - nextStart)
      const pending = readRange(nextStart, length)
      // Awaited in order below; this only keeps a later failure from going unhandled meanwhile.
      pending.catch(() => {})
      inFlight.set(nextStart, pending)
      nextStart += length
    }
  }

  while (delivered < size) {
    if (signal.aborted) {
      throw new Error('Media download cancelled')
    }
    fill()
    const pending = inFlight.get(delivered)!
    const pieces = await pending
    inFlight.delete(delivered)
    if (signal.aborted) {
      throw new Error('Media download cancelled')
    }
    for (const bytes of pieces) {
      delivered += bytes.byteLength
      options.onBytes(bytes, delivered)
    }
  }
}
