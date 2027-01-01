import { isAllowedRelayOrigin } from './relay-origin-validation'
import { mainSessionFetch } from '../../../network/main-session-fetch'
import { probeRelayOrigin } from '../region-selection/relay-region-probe'

// Mirrors cloud/apps/relay forwarder-reach.ts. Headers, so either side may be older.
const REACH_HEADER = 'x-apimes-relay-reach'
const AWAY_HEADER = 'x-apimes-relay-away'
const PROBE_EVERY_MS = 60_000
const MAX_PROBE_EVERY_MS = 3 * 60_000
const PROBES = 3
const REMEMBER_MS = 10 * 60_000
const MAX_HOSTS = 64

type Fetch = typeof globalThis.fetch

/**
 * What this computer knows about the relay the director sends it to, when that is not the director
 * itself. The director alone decides; it only learns whether that relay or everything failed.
 */
export class RelayReach {
  private failed: { url: string; at: number } | null = null
  private away: string | null = null
  private answers = 0
  private saidBack = false
  private timer: ReturnType<typeof setTimeout> | null = null
  private watcher: { onBack: () => void; fetch: Fetch } | null = null

  constructor(private readonly directorUrl: string) {}

  /** Connecting to the relay the director named did not work. */
  connectFailed(cellUrl: string | null): void {
    if (cellUrl && cellUrl !== this.directorUrl) {
      this.failed = { url: cellUrl, at: Date.now() }
    }
  }

  /** What to tell the director with the next question. */
  async headers(fetch: Fetch = mainSessionFetch): Promise<Record<string, string>> {
    if (this.away && this.answers >= PROBES && !this.saidBack) {
      this.saidBack = true
      return { [REACH_HEADER]: 'back' }
    }
    const { failed } = this
    this.failed = null
    if (!failed || Date.now() - failed.at > REMEMBER_MS) {
      return {}
    }
    const [director, cell] = await Promise.all([
      probeRelayOrigin(this.directorUrl, fetch),
      probeRelayOrigin(failed.url, fetch)
    ])
    if (director === null) {
      return { [REACH_HEADER]: 'offline' }
    }
    return cell === null ? { [REACH_HEADER]: 'blocked' } : {}
  }

  /** The director's answer names the relay it keeps this computer away from, if any. */
  answered(headers: Headers): void {
    const away = headers.get(AWAY_HEADER)
    const next = away && isAllowedRelayOrigin(away) && away !== this.directorUrl ? away : null
    if (next !== this.away) {
      this.answers = 0
      this.saidBack = false
      this.away = next
      this.probeLater(PROBE_EVERY_MS)
    }
  }

  /** Calls back once when the relay this computer is kept away from answers steadily again. */
  watch(onBack: () => void, fetch: Fetch = mainSessionFetch): void {
    this.watcher = { onBack, fetch }
    this.probeLater(PROBE_EVERY_MS)
  }

  stop(): void {
    this.watcher = null
    this.probeLater(0)
  }

  /** Runs only while this computer is kept away, and asks less often while nothing answers. */
  private probeLater(delayMs: number): void {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    const { away, watcher } = this
    if (!away || !watcher || this.answers >= PROBES) {
      return
    }
    const timer = setTimeout(() => {
      void probeRelayOrigin(away, watcher.fetch).then((latency) => {
        if (timer !== this.timer) {
          return
        }
        this.answers = latency === null ? 0 : this.answers + 1
        this.probeLater(
          latency === null ? Math.min(delayMs * 2, MAX_PROBE_EVERY_MS) : PROBE_EVERY_MS
        )
        if (this.answers === PROBES) {
          watcher.onBack()
        }
      })
    }, delayMs)
    timer.unref?.()
    this.timer = timer
  }
}

// A session that fails to open is rebuilt from scratch, and must remember why it failed.
const known = new Map<string, RelayReach>()
export function relayReachFor(directorUrl: string, relayHostId: string): RelayReach {
  const key = `${directorUrl}\0${relayHostId}`
  const reach = known.get(key) ?? new RelayReach(directorUrl)
  known.delete(key)
  known.set(key, reach)
  if (known.size > MAX_HOSTS) {
    known.delete(known.keys().next().value!)
  }
  return reach
}
