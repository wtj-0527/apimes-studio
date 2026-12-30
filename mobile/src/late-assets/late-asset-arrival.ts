const FIRST_RETRY_MS = 1_000
const LAST_RETRY_MS = 8_000
// Most late files land within a couple of minutes; past that the link is likely down, so look rarely.
const PATIENT_AFTER_MS = 120_000
const PATIENT_RETRY_MS = 60_000

type Wait = {
  readonly probe: () => Promise<unknown>
  readonly arrived: Set<() => void>
  waitedMs: number
  delayMs: number
  timer: ReturnType<typeof setTimeout> | null
}

const waits = new Map<string, Wait>()

// The shell opens the page before its late files are on the phone, and serves each one as soon as it lands.
// Asking again reads the phone's own disk, never the network. One probe per file, only while a view waits for it.
export function onLateAssetArrival(
  url: string,
  probe: () => Promise<unknown>,
  arrived: () => void
): () => void {
  let wait = waits.get(url)
  if (wait === undefined) {
    wait = { probe, arrived: new Set(), waitedMs: 0, delayMs: FIRST_RETRY_MS, timer: null }
    waits.set(url, wait)
    schedule(url, wait)
  }
  const joined = wait
  // Its own function, so two views passing the same callback leave separately.
  const notify = (): void => arrived()
  joined.arrived.add(notify)
  return () => {
    joined.arrived.delete(notify)
    if (joined.arrived.size === 0 && waits.get(url) === joined) {
      stop(joined)
      waits.delete(url)
    }
  }
}

function stop(wait: Wait): void {
  if (wait.timer !== null) {
    clearTimeout(wait.timer)
    wait.timer = null
  }
}

function schedule(url: string, wait: Wait): void {
  wait.timer = setTimeout(() => {
    wait.timer = null
    wait.waitedMs += wait.delayMs
    wait.delayMs =
      wait.waitedMs >= PATIENT_AFTER_MS
        ? PATIENT_RETRY_MS
        : Math.min(wait.delayMs * 2, LAST_RETRY_MS)
    void wait.probe().then(
      () => settle(url, wait),
      () => {
        if (waits.get(url) === wait) {
          schedule(url, wait)
        }
      }
    )
  }, wait.delayMs)
}

function settle(url: string, wait: Wait): void {
  if (waits.get(url) !== wait) {
    return
  }
  waits.delete(url)
  wait.arrived.forEach((arrived) => arrived())
  // Late files land together, so the rest are worth looking for soon.
  for (const [otherUrl, other] of waits) {
    other.waitedMs = 0
    other.delayMs = FIRST_RETRY_MS
    if (other.timer !== null) {
      stop(other)
      schedule(otherUrl, other)
    }
  }
}
