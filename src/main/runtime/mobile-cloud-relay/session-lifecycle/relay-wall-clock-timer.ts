import { onServerClockChange, serverNow } from '../../../network/server-clock'
import { isBackgroundRefreshSuspended, onSystemResume } from '../../../power/system-power-lifecycle'

type SubscribeResume = (onResume: () => void) => () => void

const onResumeOrClockChange: SubscribeResume = (onResume) => {
  const stops = [onSystemResume(onResume), onServerClockChange(onResume)]
  return () => stops.forEach((stop) => stop())
}

// Preserve the original absolute deadline across sleep and clock corrections.
export class RelayWallClockTimer {
  private timer: ReturnType<typeof setTimeout> | null = null
  private unsubscribe: (() => void) | null = null
  private dueAt = 0
  private task: (() => void) | null = null

  constructor(
    private readonly now: () => number = serverNow,
    private readonly onResume: SubscribeResume = now === serverNow
      ? onServerClockChange
      : onResumeOrClockChange,
    private readonly isSuspended: () => boolean = isBackgroundRefreshSuspended
  ) {}

  schedule(delayMs: number, task: () => void): void {
    this.cancel()
    this.dueAt = this.now() + delayMs
    this.task = task
    if (!this.isSuspended()) {
      this.arm(delayMs)
    }
    this.unsubscribe = this.onResume(() => {
      if (this.task !== task) {
        return
      }
      const left = this.dueAt - this.now()
      if (left <= 0) {
        this.fire()
      } else {
        this.arm(left)
      }
    })
  }

  get pending(): boolean {
    return this.task !== null
  }

  cancel(): void {
    clearTimeout(this.timer ?? undefined)
    this.timer = null
    this.unsubscribe?.()
    this.unsubscribe = null
    this.task = null
  }

  private arm(delayMs: number): void {
    clearTimeout(this.timer ?? undefined)
    this.timer = setTimeout(() => this.fire(), Math.min(delayMs, 2_147_483_647))
  }

  private fire(): void {
    // Keep the resume listener armed so a DarkWake timer tick defers until a real wake.
    if (this.isSuspended()) {
      clearTimeout(this.timer ?? undefined)
      this.timer = null
      return
    }
    const left = this.dueAt - this.now()
    if (left > 0) {
      this.arm(left)
      return
    }
    const task = this.task
    this.cancel()
    task?.()
  }
}
