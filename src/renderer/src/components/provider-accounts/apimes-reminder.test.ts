// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest'
import { snoozeLoginReminder } from './apimes-reminder'

it('keeps the dismissal across reloads until the 30-day deadline', async () => {
  vi.useFakeTimers()
  try {
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    snoozeLoginReminder()
    vi.resetModules()
    const { loginReminderHidden } = await import('./apimes-reminder')
    vi.setSystemTime(new Date('2026-01-30T23:59:59Z'))
    expect(loginReminderHidden()).toBe(true)
    vi.setSystemTime(new Date('2026-01-31T00:00:00Z'))
    expect(loginReminderHidden()).toBe(false)
  } finally {
    vi.useRealTimers()
    localStorage.removeItem('apimes.loginReminderUntil')
  }
})
