import type { RelayControlOrigin } from './relay-control-origin'
import type { RelayAssignment } from '../director/relay-http-client'
import { MOBILE_RELAY_CLOSE_CODE } from '#shared/remote-runtime/relay/mobile-relay-close-codes'
import { errorMessage } from '#shared/errors/error-message'
import { RelayControlClosedError } from '../control-channel/relay-control-client'
import { relayRenewalDelayMs } from '../session-lifecycle/relay-renewal-jitter'
import { RelayWallClockTimer } from '../session-lifecycle/relay-wall-clock-timer'
import { serverNow } from '../../../network/server-clock'

type RotationOptions = {
  current: () => RelayControlOrigin | null
  available: () => boolean
  token: () => string | null
  assignment: () => RelayAssignment | null
  busy: () => boolean
  /** Moves to a newer assignment after a refusal; false when there is none to move to yet. */
  replaceRefusedAssignment: (origin: RelayControlOrigin) => Promise<boolean>
  now?: () => number
  random?: () => number
}

const RETRY_MIN_MS = 5_000
const RETRY_JITTER_MS = 10_001
// A refusal is rarely temporary, so repeats are slower, except when the lease is about to end.
const REFUSED_RETRY_MIN_MS = 30_000
const REFUSED_RETRY_JITTER_MS = 30_001
const LEASE_ENDING_MS = 120_000

export function isRefusedAssignment(error: unknown): boolean {
  return (
    error instanceof RelayControlClosedError &&
    error.closeCode === MOBILE_RELAY_CLOSE_CODE.WRONG_CELL
  )
}

export class RelayControlRotation {
  private readonly timer: RelayWallClockTimer
  constructor(private readonly options: RotationOptions) {
    this.timer = new RelayWallClockTimer(options.now)
  }
  cancel(): void {
    this.timer.cancel()
  }
  schedule(): void {
    this.cancel()
    const origin = this.options.current()
    if (!origin || !this.options.available()) {
      return
    }
    const delay = relayRenewalDelayMs(
      origin.controlLeaseExpiresAt,
      (this.options.now ?? serverNow)(),
      this.options.random ?? Math.random
    )
    this.timer.schedule(delay, () => void this.rebind(origin))
  }
  private async rebind(origin: RelayControlOrigin, refusedBefore = false): Promise<void> {
    if (!this.options.available() || origin !== this.options.current()) {
      return
    }
    if (this.options.busy()) {
      this.timer.schedule(5_000, () => void this.rebind(origin))
      return
    }
    const token = this.options.token()
    const assignment = this.options.assignment()
    if (!token || !assignment) {
      return
    }
    try {
      await origin.rebind(token, assignment)
      if (this.options.available() && origin === this.options.current()) {
        this.schedule()
      }
    } catch (error) {
      if (!this.options.available() || origin !== this.options.current()) {
        return
      }
      const refused = isRefusedAssignment(error)
      this.timer.schedule(
        this.retryDelayMs(origin, refused && refusedBefore),
        () => void (refused ? this.replaceRefused(origin) : this.rebind(origin))
      )
    }
  }
  private retryDelayMs(origin: RelayControlOrigin, slow: boolean): number {
    const random = (this.options.random ?? Math.random)()
    const leaseLeftMs = origin.controlLeaseExpiresAt - (this.options.now ?? serverNow)()
    return slow && leaseLeftMs > LEASE_ENDING_MS
      ? REFUSED_RETRY_MIN_MS + Math.floor(random * REFUSED_RETRY_JITTER_MS)
      : RETRY_MIN_MS + Math.floor(random * RETRY_JITTER_MS)
  }
  // A stale epoch is refused until the lease ends; only a newer assignment gets past that.
  private async replaceRefused(origin: RelayControlOrigin): Promise<void> {
    if (!this.options.available() || origin !== this.options.current()) {
      return
    }
    let replaced = false
    try {
      replaced = await this.options.replaceRefusedAssignment(origin)
    } catch (error) {
      console.warn('[relay] replacing a refused assignment failed:', errorMessage(error))
    }
    if (replaced) {
      this.schedule()
    } else if (!this.timer.pending) {
      // The refusal may have been temporary, so the current epoch is still tried. A recovery that
      // ran meanwhile may already have scheduled the next renewal.
      await this.rebind(origin, true)
    }
  }
}
