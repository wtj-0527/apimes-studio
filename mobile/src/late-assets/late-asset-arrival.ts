const FIRST_RETRY_MS = 1_000
const LAST_RETRY_MS = 8_000

const arrivals = new Map<string, Promise<void>>()

// The shell opens the page before its late files are on the phone, and serves each one as soon as it lands.
// Asking again reads the phone's own disk, never the network. One probe per file, however many views wait for it.
export function whenLateAssetArrives(url: string, probe: () => Promise<unknown>): Promise<void> {
  const known = arrivals.get(url)
  if (known !== undefined) {
    return known
  }
  const arrival = probeUntilServed(probe)
  arrivals.set(url, arrival)
  return arrival
}

async function probeUntilServed(probe: () => Promise<unknown>): Promise<void> {
  for (let delayMs = FIRST_RETRY_MS; ; delayMs = Math.min(delayMs * 2, LAST_RETRY_MS)) {
    await new Promise((resolve) => setTimeout(resolve, delayMs))
    try {
      await probe()
      return
    } catch {
      // Not landed yet.
    }
  }
}
