const SPEED_WINDOW_MS = 5000
const WARM_UP_MS = 750
/** A resumed or reopened transfer delivers what was already waiting at once; that isn't speed. */
const SETTLE_MS = 200
const STALL_MS = 3000
const MAX_STALL_MS = 15_000
const SAMPLE_SPACING_MS = 100
const MAX_ETA_SECONDS = 100 * 3600

export type TransferReading = {
  /** Bytes per second; null until there is enough to measure, 0 while nothing arrives. */
  speed: number | null
  etaSeconds: number | null
  elapsedSeconds: number
}

/**
 * Speed over the last seconds of one transfer, from the byte counts its owner already has. Read it
 * about once a second. What was there before the first count, or arrived while nobody looked (a
 * phone app in the background), is never counted.
 */
export function createTransferMeter(now: () => number = Date.now): {
  add: (bytes: number, total: number) => void
  read: () => TransferReading
} {
  let samples: { bytes: number; time: number }[] = []
  let gaps: number[] = []
  let last = { bytes: -1, total: 0 }
  let startedAt = now()
  let settleUntil = 0
  let advancedAt = startedAt
  let seenAt = startedAt

  // A large chunk on a slow link can take longer than 3 s to arrive; that isn't a stall.
  const stallMs = (): number => {
    const usual = gaps.toSorted((a, b) => a - b)[gaps.length >> 1] ?? 0
    return Math.min(MAX_STALL_MS, Math.max(STALL_MS, usual * 2))
  }
  const look = (time: number): void => {
    if (time < seenAt || time - seenAt > STALL_MS) {
      samples = []
      gaps = []
      advancedAt = time
    }
    seenAt = time
  }

  return {
    add(bytes, total) {
      const time = now()
      look(time)
      const restarted = bytes < last.bytes || (last.total > 0 && total !== last.total)
      if (restarted) {
        samples = []
        gaps = []
        startedAt = time
      } else if (bytes === last.bytes) {
        last.total = total
        return
      }
      last = { bytes, total }
      const gap = time - advancedAt
      if (gap >= stallMs()) {
        samples = []
      }
      if (samples.length > 0) {
        gaps = [...gaps.slice(-4), gap]
      } else if (!restarted && gap > 0) {
        gaps = [gap]
      }
      advancedAt = time
      if (bytes <= 0) {
        return
      }
      if (samples.length === 0) {
        settleUntil = time + SETTLE_MS
      }
      const sample = { bytes, time }
      const previous = samples.at(-2)
      if (time < settleUntil) {
        samples = [sample]
      } else if (previous && time - previous.time < SAMPLE_SPACING_MS) {
        samples[samples.length - 1] = sample
      } else {
        samples.push(sample)
      }
      while (samples.length > 2 && samples[1]!.time <= time - SPEED_WINDOW_MS) {
        samples.shift()
      }
    },
    read() {
      const time = now()
      look(time)
      const first = samples[0]
      const latest = samples.at(-1)
      const span = first && latest ? latest.time - first.time : 0
      const speed =
        time - advancedAt >= stallMs()
          ? 0
          : span >= WARM_UP_MS
            ? (latest!.bytes - first!.bytes) / (span / 1000)
            : null
      const eta = speed && last.total > 0 ? Math.ceil((last.total - last.bytes) / speed) : null
      return {
        speed,
        etaSeconds: eta !== null && eta > 0 && eta < MAX_ETA_SECONDS ? eta : null,
        elapsedSeconds: Math.max(0, Math.floor((time - startedAt) / 1000))
      }
    }
  }
}
