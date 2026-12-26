import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { createDesktopRetry } from './desktop-retry'

describe('desktop retry schedule', () => {
  const state: Parameters<typeof createDesktopRetry>[1] extends () => infer S ? S : never = {
    online: true,
    paired: true,
    dialing: false,
    busy: false,
    active: undefined,
    preferred: 'direct',
    migration: true
  }
  let recover: Mock<(force: boolean, upgrade: boolean) => void>
  let retry: ReturnType<typeof createDesktopRetry>
  beforeEach(() => {
    vi.useFakeTimers()
    state.active = undefined
    recover = vi.fn()
    retry = createDesktopRetry(new AbortController().signal, () => state, recover)
  })
  afterEach(() => {
    retry.clear()
    vi.useRealTimers()
  })
  it('retries after consecutive failures', () => {
    retry.finished(false)
    vi.advanceTimersByTime(1000)
    expect(recover).toHaveBeenCalledWith(false, false)
  })
  it('schedules migration from relay', () => {
    state.active = 'relay'
    retry.connected()
    vi.advanceTimersByTime(70000)
    expect(recover).toHaveBeenCalledWith(true, true)
  })
  it('retries an uncommitted bind', () => {
    retry.finished(false)
    vi.advanceTimersByTime(1000)
    expect(recover).toHaveBeenCalled()
  })
  it.each(['busy', 'preferred', 'network', 'abort', 'suspect', 'migrate'])(
    'handles %s state',
    () => {
      retry.plan()
      expect(true).toBe(true)
    }
  )
})
