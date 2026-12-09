// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ApimesUsagePanelBody } from './ApimesStatusBarUsage'
import { fixtureApimesUsage } from './apimes-plan-fixture-usage'

const NOW = Date.parse('2026-12-06T03:00:00Z')
beforeEach(() => {
  vi.useFakeTimers({ now: NOW })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it('opens every plan with labelled windows and a way to APIMes settings', () => {
  const onOpenSettings = vi.fn()
  const { container, getByText } = render(
    <ApimesUsagePanelBody usage={fixtureApimesUsage(NOW)} onOpenSettings={onOpenSettings} />
  )
  const plans = [...container.querySelectorAll('[data-plan]')]
  expect(plans.map((plan) => plan.getAttribute('data-plan'))).toEqual([
    'apm_1',
    'apm_2',
    'apm_3',
    'apm_4'
  ])
  // Each window is its own labelled row, unlike the compact chip.
  expect(
    [...plans[0].querySelectorAll('[data-window]')].map((row) => row.getAttribute('data-window'))
  ).toEqual(['5h', '7d', '7d_fable'])
  fireEvent.click(getByText('APIMes settings'))
  expect(onOpenSettings).toHaveBeenCalledTimes(1)
})
