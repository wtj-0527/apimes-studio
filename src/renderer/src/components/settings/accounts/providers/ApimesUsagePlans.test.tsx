// @vitest-environment happy-dom

import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { ApimesUsagePlans } from './ApimesUsagePlans'
import type { ApimesUsage } from '../../../../../../shared/mes/apimes/apimes-agent-routing'

afterEach(cleanup)

const NOW = Date.parse('2026-12-04T03:00:00Z')
const numbers = new Intl.NumberFormat('en')

function usage(): ApimesUsage {
  return {
    planName: 'Token Plan',
    valid: true,
    windows: [],
    today: null,
    seats: [
      {
        id: 'apm_1',
        name: 'Claude-02',
        platform: 'claude',
        windows: [
          { window: '5h', usedPercent: 0, resetAt: null },
          // 3 days 5 hours away.
          { window: '7d', usedPercent: 99, resetAt: '2026-12-07T08:00:00Z' },
          { window: '7d_fable', usedPercent: 0, resetAt: '2026-12-04T03:42:00Z' }
        ]
      },
      {
        id: 'apm_2',
        name: 'Codex-01',
        platform: 'codex',
        windows: [{ window: '7d', usedPercent: 35, resetAt: '2026-12-04T08:30:00Z' }]
      },
      { id: 'apm_3', name: 'Legacy', platform: null, windows: [] }
    ]
  }
}

it('shows each plan with its platform logo, a progress bar and the time left to reset', () => {
  const { container } = render(
    <ApimesUsagePlans
      usage={usage()}
      numbers={numbers}
      formatReset={(iso) => iso ?? ''}
      now={NOW}
    />
  )
  const plans = container.querySelectorAll('[data-plan]')
  expect(plans).toHaveLength(3)
  expect(plans[0].querySelector('[data-platform="claude"]')).toBeTruthy()
  expect(plans[1].querySelector('[data-platform="codex"]')).toBeTruthy()
  // No platform from APIMes: no logo rather than a wrong one.
  expect(plans[2].querySelector('[data-platform]')).toBeNull()

  const sevenDay = plans[0].querySelector('[data-window="7d"]')!
  expect(sevenDay.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('99')
  expect(sevenDay.textContent).toContain('99%')
  expect(sevenDay.textContent).toContain('3d 5h')
  expect(sevenDay.querySelector('.bg-destructive')).toBeTruthy()

  expect(plans[0].querySelector('[data-window="7d_fable"]')?.textContent).toContain('42m')
  expect(plans[0].querySelector('[data-window="5h"]')?.textContent).toContain('0%')
  const codex = plans[1].querySelector('[data-window="7d"]')!
  expect(codex.textContent).toContain('5h 30m')
  expect(codex.querySelector('.bg-status-success')).toBeTruthy()
})
