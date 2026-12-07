// @vitest-environment happy-dom
// Mes fork layer: a relay refused by the APIMes Studio subscription explains why and links to it.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setMesUpstreamTestMode } from '../../../../shared/branding/mes-fork-mode'
import { APIMES_STUDIO_PLAN_URL } from '../../../../shared/mes/apimes/apimes-agent-routing'

const openAppHttpLink = vi.hoisted(() => vi.fn())
vi.mock('@/lib/browser/navigation/app-http-link-open', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  openAppHttpLink
}))

import { MobileRelayMintFailureNotice } from './mobile-relay-mint-failure-notice'

beforeEach(() => {
  setMesUpstreamTestMode(false)
  openAppHttpLink.mockReset()
})
afterEach(() => {
  cleanup()
  setMesUpstreamTestMode(true)
})

function renderNotice(code: string) {
  const handlers = { onUseLan: vi.fn(), onRetry: vi.fn(), onCopyDiagnostics: vi.fn() }
  render(
    <MobileRelayMintFailureNotice
      failure={{ code, stage: 'create_pairing_relay', message: code }}
      {...handlers}
    />
  )
  return handlers
}

it('asks for a Studio subscription and opens the plan page', () => {
  const handlers = renderNotice('relay_not_entitled')
  expect(screen.getByRole('alert').textContent).toContain('needs a Studio subscription')
  fireEvent.click(screen.getByTestId('relay-studio-plan-subscribe'))
  expect(openAppHttpLink).toHaveBeenCalledWith(APIMES_STUDIO_PLAN_URL)
  // LAN pairing stays free; retrying the relay would only be refused again.
  fireEvent.click(screen.getByText('Use LAN'))
  expect(handlers.onUseLan).toHaveBeenCalled()
  expect(screen.queryByText('Retry Relay')).toBeNull()
})

it('says the day’s relay traffic is used up, without a subscribe button', () => {
  renderNotice('relay_daily_limit')
  expect(screen.getByRole('alert').textContent).toContain('relay traffic is used up')
  expect(screen.queryByTestId('relay-studio-plan-subscribe')).toBeNull()
  expect(screen.queryByText('Retry Relay')).toBeNull()
})

it('keeps other failures as they were', () => {
  renderNotice('relay_network')
  expect(screen.queryByTestId('relay-studio-plan-subscribe')).toBeNull()
  expect(screen.getByText('Retry Relay')).toBeTruthy()
})
