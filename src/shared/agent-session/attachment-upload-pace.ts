// Windows to keep a size after a larger one moved no more bytes, doubled each time that repeats.
const HOLD_WINDOWS = 8
const MAX_HOLD_WINDOWS = 64
const WORTHWHILE_GAIN = 1.25

/**
 * Sizes chunks from each window's least delayed reply, so one stall cannot shrink it. Backs off when
 * chunks queue on the link, and grows when only the computer is slow to answer.
 */
export function createUploadPace(width: number, maximum: number, startMs: number) {
  const smallest = maximum / 8
  let chunkBytes = maximum / width
  let minRtt = startMs
  let samples = 0
  let fastest = Infinity
  let windowSentAt = 0
  let grewFrom: { bytes: number; rate: number } | null = null
  let hold = 0
  let nextHold = HOLD_WINDOWS

  function resize(rate: number): void {
    if (grewFrom && rate < grewFrom.rate * WORTHWHILE_GAIN) {
      chunkBytes = grewFrom.bytes
      grewFrom = null
      hold = nextHold
      nextHold = Math.min(MAX_HOLD_WINDOWS, nextHold * 2)
      return
    }
    if (grewFrom) {
      nextHold = HOLD_WINDOWS
      grewFrom = null
    }
    // Delay left at the smallest chunk is not ours to remove by shrinking.
    if (chunkBytes === smallest) {
      minRtt = fastest
    }
    const excess = fastest - minRtt
    if (excess > Math.max(60, minRtt / 2)) {
      chunkBytes = Math.max(smallest, chunkBytes / (excess > Math.max(150, minRtt) ? 4 : 2))
    } else if (hold > 0) {
      hold -= 1
    } else if (excess < Math.max(30, minRtt / 4) && chunkBytes < maximum) {
      grewFrom = { bytes: chunkBytes, rate }
      chunkBytes = Math.min(maximum, chunkBytes * 2)
    }
  }

  return {
    chunkBytes: () => chunkBytes,
    /** Spreads a window over one round trip. */
    gapMs: () => (width > 1 ? Math.min(125, Math.floor(minRtt / width)) : 0),
    observe(bytes: number, sentAt: number, repliedAt: number): void {
      if (width === 1 || bytes !== chunkBytes) {
        return
      }
      if (samples === 0) {
        windowSentAt = sentAt
      }
      const elapsed = repliedAt - sentAt
      minRtt = Math.min(minRtt, elapsed)
      fastest = Math.min(fastest, elapsed)
      if (++samples < width) {
        return
      }
      resize((width * bytes) / Math.max(1, repliedAt - windowSentAt))
      samples = 0
      fastest = Infinity
    }
  }
}
