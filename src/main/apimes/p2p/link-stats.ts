import { randomUUID } from 'node:crypto'

export function peerCounters() {
  return {
    attempts: 0,
    connected: 0,
    dropped: 0,
    bytes: 0,
    failed: { unsupported: 0, busy: 0, gather_timeout: 0, connect_timeout: 0, other: 0 },
    connect_ms: { count: 0, sum: 0, max: 0 }
  }
}
export type PeerCounters = ReturnType<typeof peerCounters>
export const increment = (n: number) => Math.min(1_000_000, n + 1)
export function addBytes(c: { bytes: number }, n: number) {
  if (Number.isSafeInteger(n) && n > 0) {
    c.bytes = Math.min(2 ** 40, c.bytes + n)
  }
}
export function connected(c: PeerCounters, started: number) {
  c.connected = increment(c.connected)
  const ms = c.connect_ms
  if (ms.count < 1_000_000) {
    const elapsed = Math.min(600000, Math.max(0, Math.round(performance.now() - started)))
    ms.count++
    ms.sum += elapsed
    ms.max = Math.max(ms.max, elapsed)
  }
}

export class LinkBatches<T extends object> {
  protected pending?: T & { batch_id: string }
  private current?: T
  constructor(private create: () => T) {}
  update(apply: (c: T) => void) {
    try {
      apply((this.current ??= this.create()))
    } catch {
      /* Counters must never interrupt a connection. */
    }
  }
  snapshot() {
    if (!this.pending && this.current) {
      this.pending = { batch_id: randomUUID(), ...this.current }
      this.current = undefined
    }
    return this.pending
  }
  acknowledge(id: string | undefined) {
    if (this.pending?.batch_id === id) {
      this.pending = undefined
    }
  }
}
