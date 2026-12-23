import { RelayWallClockTimer } from '../session-lifecycle/relay-wall-clock-timer'
import { serverNow } from '../../../network/server-clock'
import type { RelayControlOrigin } from './relay-control-origin'
import type { RelayAssignment } from '../director/relay-http-client'
import { relayRenewalDelayMs } from '../session-lifecycle/relay-renewal-jitter'

type RotationOptions = {
  current: () => RelayControlOrigin | null
  available: () => boolean
  token: () => string | null
  assignment: () => RelayAssignment | null
  busy: () => boolean
  now?: () => number
  random?: () => number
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
  private async rebind(origin: RelayControlOrigin): Promise<void> {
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
    } catch {
      if (this.options.available() && origin === this.options.current()) {
        this.timer.schedule(
          5_000 + Math.floor((this.options.random ?? Math.random)() * 10_001),
          () => void this.rebind(origin)
        )
      }
    }
  }
}
