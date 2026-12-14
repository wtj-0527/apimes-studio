import { describe, expect, it, vi } from 'vitest'
import {
  MobileRelayBackgroundGraceTimer,
  RELAY_BACKGROUND_GRACE_MS
} from './mobile-relay-background-grace'

describe('MobileRelayBackgroundGraceTimer', () => {
  it('expires after 30 seconds when retention is disabled', () => {
    vi.useFakeTimers()
    const expired = vi.fn()
    const timer = new MobileRelayBackgroundGraceTimer(
      { now: () => Date.now(), setTimer: setTimeout, clearTimer: clearTimeout },
      expired
    )
    timer.arm()
    vi.advanceTimersByTime(RELAY_BACKGROUND_GRACE_MS - 1)
    expect(expired).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(expired).toHaveBeenCalledOnce()
    vi.useRealTimers()
  })

  it('clears a pending expiry when retention is enabled', () => {
    vi.useFakeTimers()
    const expired = vi.fn()
    const timer = new MobileRelayBackgroundGraceTimer(
      { now: () => Date.now(), setTimer: setTimeout, clearTimer: clearTimeout },
      expired
    )
    timer.arm()
    timer.clear()
    vi.advanceTimersByTime(RELAY_BACKGROUND_GRACE_MS)
    expect(expired).not.toHaveBeenCalled()
    vi.useRealTimers()
  })
})
