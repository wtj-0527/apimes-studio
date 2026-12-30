export const PROBE_CHUNK_BYTES = 32768
// One chunk of random bytes as base64: a share's relay link compresses text, which plain filler would hide in.
export const SHARE_FILLER_LENGTH = 4 * Math.ceil(PROBE_CHUNK_BYTES / 3)
/** Also the most a host serves a teammate in one test. */
export const PROBE_LIMITS = {
  relay: { window: 8, chunks: 64 },
  peer: { window: 128, chunks: 1024 }
}

export async function measureTransfer(
  route: 'relay' | 'peer',
  read: (large: boolean) => Promise<void>,
  signal: AbortSignal
) {
  const samples: number[] = []
  for (let n = 0; n < 5; n++) {
    signal.throwIfAborted()
    const start = performance.now()
    await read(false)
    samples.push(performance.now() - start)
  }
  const limit = PROBE_LIMITS[route]
  const deadline = performance.now() + 5000
  let issued = 0
  let completed = 0
  let first = 0
  let last = 0
  let stopped = false
  const pull = async () => {
    while (!stopped && issued < limit.chunks && performance.now() < deadline) {
      signal.throwIfAborted()
      issued++
      await read(true)
      if (stopped) {
        return
      }
      last = performance.now()
      if (!completed) {
        first = last
      }
      completed++
    }
  }
  let timeout: NodeJS.Timeout | undefined
  try {
    const cutoff = new Promise<void>((resolve) => {
      timeout = setTimeout(resolve, 5000)
    })
    await Promise.race([Promise.all(Array.from({ length: limit.window }, pull)), cutoff])
    signal.throwIfAborted()
    if (completed < 2) {
      throw new Error('insufficient data')
    }
    // Exclude first-byte latency. Only count complete chunks after the first response.
    return {
      ms: Math.round(samples.sort((a, b) => a - b)[2]!),
      mbps: ((completed - 1) * PROBE_CHUNK_BYTES * 8) / 1000 / Math.max(last - first, 0.001)
    }
  } finally {
    stopped = true
    clearTimeout(timeout)
  }
}
