import { relayForegroundService } from '../../modules/apimes-relay-foreground/src'

type Hold = { until: number; durationMs: number }

const holds = new Set<Hold>()

/** Android freezes JS timers while the app is in the background. They run until the returned call, or
 *  for this long at most; holds overlap, and the longest counts. Does nothing elsewhere. */
export function holdBackgroundTimers(durationMs: number): () => void {
  const hold = { until: Date.now() + durationMs, durationMs }
  holds.add(hold)
  applyBackgroundTimerHolds()
  return () => {
    if (holds.delete(hold)) {
      applyBackgroundTimerHolds()
    }
  }
}

export function applyBackgroundTimerHolds(): void {
  const now = Date.now()
  let longestMs = 0
  for (const hold of holds) {
    if (hold.until <= now) {
      holds.delete(hold)
    }
    // A clock set back must not lengthen one.
    longestMs = Math.max(longestMs, Math.min(hold.until - now, hold.durationMs))
  }
  relayForegroundService?.setAwake(longestMs)
}
