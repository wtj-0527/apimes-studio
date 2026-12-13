// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ApimesPlanSegments, apimesPlanSegments } from './ApimesStatusBarPlans'
import { fixtureApimesUsage } from './apimes-plan-fixture-usage'

// The countdowns are relative to the clock, so it is pinned.
const NOW = Date.parse('2026-12-06T03:00:00Z')
beforeEach(() => {
  vi.useFakeTimers({ now: NOW })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it('shows every plan compactly: logo, bar and its tightest window, with the reset only when nearly used up', () => {
  const plans = apimesPlanSegments(fixtureApimesUsage(NOW))
  // The Fable quota stays in the usage panel and Settings, as upstream's chip shows only 5h and weekly.
  expect(plans.map((plan) => plan.windows.map((entry) => entry.window))).toEqual([
    ['5h', '7d'],
    ['7d'],
    ['7d'],
    ['7d']
  ])
  const { container } = render(<ApimesPlanSegments plans={plans} display="used" />)
  const rows = [...container.querySelectorAll('[data-apimes-plan]')]
  expect(rows.map((row) => row.getAttribute('title'))).toEqual([
    'Claude-02',
    'Claude-01',
    'Codex-02',
    'Codex-01'
  ])
  expect(rows[0].querySelector('[data-platform="claude"]')).toBeTruthy()
  expect(rows[3].querySelector('[data-platform="codex"]')).toBeTruthy()
  expect(rows[0].querySelectorAll('[data-usage-bar]')).toHaveLength(1)
  // One number per plan, its tightest window (Claude-02: the used-up weekly, not the idle 5h).
  // The labelled 5h / weekly rows are in the click-open panel; only a plan at 90%+ shows its reset.
  expect(rows.map((row) => row.textContent)).toEqual(['100%1d 5h', '97%1d 18h', '1%', '17%'])
  expect(rows[0].querySelector('[data-apimes-plan-reset]')?.textContent).toBe('1d 5h')
  expect(rows[3].querySelector('[data-apimes-plan-reset]')).toBeNull()
  // Same colors as Settings' plan cards: red for the exhausted weekly window, green at 17%.
  expect(rows[0].querySelector('[data-usage-bar] .bg-destructive')).toBeTruthy()
  expect(rows[3].querySelector('[data-usage-bar] .bg-status-success')).toBeTruthy()
  expect(rows[0].querySelector('.text-destructive')?.textContent).toBe('100%')
})

it('falls back to the key’s own windows for a single-plan key', () => {
  const plans = apimesPlanSegments({
    planName: null,
    valid: true,
    seats: [],
    today: null,
    windows: [{ window: '5h', usedPercent: 23, resetAt: null }]
  })
  expect(plans).toEqual([
    { key: 'key', name: 'APIMes', platform: null, windows: [plans[0].windows[0]] }
  ])
})
