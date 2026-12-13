// APIMes fork layer: the network health a relay cell adds to its minute report to APIMes (王总
// 12-10), so the APIMes admin page can chart connection success, failures and latency per hour.
// Counts cover the time since the last report; latencies are bounded reservoirs per window.

/** Latency samples kept per window; enough for a stable p95 at relay connection rates. */
export const RELAY_REPORT_LATENCY_SAMPLES = 512

export type RelayReportHealth = {
  phone_accepts: number
  phone_rejections: number
  auth_successes: number
  auth_failures: number
  reconnects: number
  /** Desktop control round trip (relay ↔ desktop), ms; 0 when no sample. */
  rtt_p50_ms: number
  rtt_p95_ms: number
  rtt_samples: number
  /** Time to accept a phone connection, ms; 0 when no sample. */
  accept_p50_ms: number
  accept_p95_ms: number
  accept_samples: number
}

function nearestRank(sorted: readonly number[], rank: number): number {
  if (sorted.length === 0) {
    return 0
  }
  return sorted[Math.max(0, Math.ceil(rank * sorted.length) - 1)] ?? 0
}

function summary(samples: readonly number[]): { p50: number; p95: number } {
  const sorted = [...samples].filter((v) => Number.isFinite(v) && v >= 0).sort((a, b) => a - b)
  return { p50: Math.round(nearestRank(sorted, 0.5)), p95: Math.round(nearestRank(sorted, 0.95)) }
}

/** Keeps a uniform sample of everything seen (reservoir sampling). */
function keep(samples: number[], seenBefore: number, value: number, random: () => number): void {
  if (samples.length < RELAY_REPORT_LATENCY_SAMPLES) {
    samples.push(value)
    return
  }
  const slot = Math.floor(random() * (seenBefore + 1))
  if (slot < RELAY_REPORT_LATENCY_SAMPLES) {
    samples[slot] = value
  }
}

export class RelayReportHealthWindow {
  private phoneAccepts = 0
  private phoneRejections = 0
  private authSuccesses = 0
  private authFailures = 0
  private reconnects = 0
  private rtt: number[] = []
  private rttSeen = 0
  private accept: number[] = []
  private acceptSeen = 0

  constructor(private readonly random: () => number = Math.random) {}

  recordAuth(success: boolean): void {
    if (success) {
      this.authSuccesses++
    } else {
      this.authFailures++
    }
  }

  recordReconnect(): void {
    this.reconnects++
  }

  recordPhoneAccepted(totalMs: number): void {
    this.phoneAccepts++
    keep(this.accept, this.acceptSeen++, totalMs, this.random)
  }

  recordPhoneRejection(): void {
    this.phoneRejections++
  }

  recordControlRtt(rttMs: number): void {
    keep(this.rtt, this.rttSeen++, rttMs, this.random)
  }

  /** The window since the last call; starts a new one. */
  take(): RelayReportHealth {
    const rtt = summary(this.rtt)
    const accept = summary(this.accept)
    const out: RelayReportHealth = {
      phone_accepts: this.phoneAccepts,
      phone_rejections: this.phoneRejections,
      auth_successes: this.authSuccesses,
      auth_failures: this.authFailures,
      reconnects: this.reconnects,
      rtt_p50_ms: rtt.p50,
      rtt_p95_ms: rtt.p95,
      rtt_samples: this.rttSeen,
      accept_p50_ms: accept.p50,
      accept_p95_ms: accept.p95,
      accept_samples: this.acceptSeen
    }
    this.phoneAccepts = 0
    this.phoneRejections = 0
    this.authSuccesses = 0
    this.authFailures = 0
    this.reconnects = 0
    this.rtt = []
    this.rttSeen = 0
    this.accept = []
    this.acceptSeen = 0
    return out
  }

  /** A failed report hands its counts back so the next one carries them (latencies are dropped). */
  restore(health: RelayReportHealth): void {
    this.phoneAccepts += health.phone_accepts
    this.phoneRejections += health.phone_rejections
    this.authSuccesses += health.auth_successes
    this.authFailures += health.auth_failures
    this.reconnects += health.reconnects
  }
}
