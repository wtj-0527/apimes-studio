import { acceptsTail } from './tail-window.js'
import type { RelayIdentity } from '../credentials/credential-store.js'
import type { ForwarderBatch, ForwarderUsage } from './forwarder-protocol.js'
import type { RelayRouteState } from './relay-route-state.js'

// A report this soon after a computer left may have been counted before it left.
export const IN_FLIGHT_MS = 15_000

const same = (left: RelayIdentity, right: RelayIdentity) =>
  left.userId === right.userId && left.relayHostId === right.relayHostId

/** What the forwarder still has to report for computers that left it, and its last report counted. */
export class ForwarderSettlement {
  constructor(
    private readonly state: Pick<RelayRouteState, 'unsettled' | 'counted'>,
    private readonly save: () => void,
    private readonly now: () => number
  ) {}

  identities(): RelayIdentity[] {
    return this.state.unsettled
  }

  acceptsTail(id: string) {
    return acceptsTail(this.state.unsettled, id, this.now())
  }

  owes(identity: RelayIdentity): boolean {
    return this.state.unsettled.some((entry) => same(entry, identity))
  }

  /** Nobody waits for the last usage any more; answers whose it was. The caller saves. */
  abandon(): string[] {
    const owed = new Set(this.state.unsettled.map(({ userId }) => userId))
    this.state.unsettled = []
    return [...owed]
  }

  /** The computer left; the caller saves. */
  left({ userId, relayHostId }: RelayIdentity): void {
    this.returned({ userId, relayHostId })
    this.state.unsettled.push({ userId, relayHostId, since: this.now() })
  }

  /** The computer is on the forwarder again; the caller saves. */
  returned(identity: RelayIdentity): void {
    this.state.unsettled = this.state.unsettled.filter((entry) => !same(entry, identity))
  }

  /**
   * The usage not counted yet. A forwarder that never heard its report was counted sends those bytes
   * again inside the next one.
   */
  uncounted<Row extends ForwarderUsage>(rows: Row[], batch: ForwarderBatch | undefined): Row[] {
    const { counted } = this.state
    if (!batch || counted?.run !== batch.run || counted.number <= batch.confirmed) {
      return rows
    }
    const before = new Map(counted.rows.map((row) => [row.user_id, row]))
    return rows.map((row) => {
      const known = before.get(row.user_id)
      return known
        ? {
            ...row,
            bytes: Math.max(0, (row.bytes ?? 0) - (known.bytes ?? 0)),
            desktop_bytes: Math.max(0, (row.desktop_bytes ?? 0) - (known.desktop_bytes ?? 0))
          }
        : row
    })
  }

  /** APIMes took the report that arrived at `arrivedAt`. */
  counted(
    rows: (ForwarderUsage & { hosts?: number; phones?: number })[],
    batch: ForwarderBatch | undefined,
    arrivedAt: number
  ): void {
    if (batch) {
      this.state.counted = {
        run: batch.run,
        number: batch.number,
        rows: rows
          .filter((row) => row.bytes || row.desktop_bytes)
          .map(({ user_id, bytes, desktop_bytes }) => ({ user_id, bytes, desktop_bytes }))
      }
    }
    const connected = new Set(rows.filter(({ hosts, phones }) => hosts || phones).map(({ user_id }) => user_id))
    this.state.unsettled = this.state.unsettled.filter(
      ({ userId, since }) => connected.has(userId) || arrivedAt - since < IN_FLIGHT_MS
    )
    this.save()
  }
}

/** Numbers the forwarder's reports, so one whose answer got lost is not counted twice. */
export class ReportBatches {
  private number = 0
  private confirmedNumber = 0

  constructor(private readonly run: string) {}

  next(): ForwarderBatch {
    return { run: this.run, number: ++this.number, confirmed: this.confirmedNumber }
  }

  confirmed(): void {
    this.confirmedNumber = this.number
  }
}
