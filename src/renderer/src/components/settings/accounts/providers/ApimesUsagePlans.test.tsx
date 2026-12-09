// @vitest-environment happy-dom

import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ApimesUsagePlans } from './ApimesUsagePlans'
import type { ApimesUsage } from '../../../../../../shared/mes/apimes/apimes-agent-routing'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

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
        orderNo: 'apm_1',
        unifiedEnabled: true,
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
        orderNo: 'apm_2',
        unifiedEnabled: false,
        windows: [{ window: '7d', usedPercent: 35, resetAt: '2026-12-04T08:30:00Z' }]
      },
      {
        id: 'apm_3',
        name: 'Legacy',
        platform: null,
        windows: [],
        orderNo: null,
        unifiedEnabled: null
      }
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

it('switches a plan on or off for the unified key and re-reads usage', async () => {
  const setUnifiedSeat = vi.fn().mockResolvedValue({ ok: true, enabled: true })
  vi.stubGlobal('api', { mesApimes: { setUnifiedSeat } })
  const onSeatsChanged = vi.fn()
  const { container } = render(
    <ApimesUsagePlans
      usage={usage()}
      numbers={numbers}
      formatReset={(iso) => iso ?? ''}
      now={NOW}
      onSeatsChanged={onSeatsChanged}
    />
  )
  const switches = container.querySelectorAll('[data-testid="apimes-unified-seat-switch"]')
  // A plan without an order number (or an older APIMes) has no switch.
  expect(switches).toHaveLength(2)
  expect(switches[0].getAttribute('aria-checked')).toBe('true')
  expect(switches[1].getAttribute('aria-checked')).toBe('false')
  fireEvent.click(switches[1])
  expect(setUnifiedSeat).toHaveBeenCalledWith('apm_2', true)
  await waitFor(() => expect(onSeatsChanged).toHaveBeenCalledTimes(1))
  expect(switches[1].getAttribute('aria-checked')).toBe('true')
})

it('puts the switch back when APIMes refuses', async () => {
  const setUnifiedSeat = vi.fn().mockResolvedValue({ ok: false, error: 'seat_not_found' })
  vi.stubGlobal('api', { mesApimes: { setUnifiedSeat } })
  const onSeatsChanged = vi.fn()
  const { container } = render(
    <ApimesUsagePlans
      usage={usage()}
      numbers={numbers}
      formatReset={(iso) => iso ?? ''}
      now={NOW}
      onSeatsChanged={onSeatsChanged}
    />
  )
  const first = container.querySelector('[data-testid="apimes-unified-seat-switch"]')!
  fireEvent.click(first)
  await waitFor(() => expect(first.getAttribute('aria-checked')).toBe('true'))
  await waitFor(() => expect(first.hasAttribute('disabled')).toBe(false))
  expect(onSeatsChanged).not.toHaveBeenCalled()
})
