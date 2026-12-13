// @vitest-environment happy-dom
// APIMes fork layer: a relay refused by the APIMes Studio subscription explains why and links to it.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setApimesUpstreamTestMode } from '../../../../shared/branding/apimes-fork-mode'
import { APIMES_STUDIO_PLAN_URL } from '../../../../shared/apimes/apimes/apimes-agent-routing'

const openAppHttpLink = vi.hoisted(() => vi.fn())
vi.mock('@/lib/browser/navigation/app-http-link-open', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  openAppHttpLink
}))

import { MobileRelayMintFailureNotice } from './mobile-relay-mint-failure-notice'

const refreshAuth = vi.fn()

beforeEach(() => {
  setApimesUpstreamTestMode(false)
  openAppHttpLink.mockReset()
  refreshAuth.mockReset()
  vi.stubGlobal('api', { orcaProfiles: { refreshAuth } })
})
afterEach(() => {
  cleanup()
  setApimesUpstreamTestMode(true)
  vi.unstubAllGlobals()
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
  expect(screen.queryByTestId('relay-studio-plan-recheck')).toBeNull()
  expect(screen.queryByText('Retry Relay')).toBeNull()
})

it('keeps other failures as they were', () => {
  renderNotice('relay_network')
  expect(screen.queryByTestId('relay-studio-plan-subscribe')).toBeNull()
  expect(screen.getByText('Retry Relay')).toBeTruthy()
})

// Subscribing happens in the browser; coming back must not wait for the hourly capability refresh.
it('rechecks the account after subscribing and retries the relay once entitled', async () => {
  refreshAuth.mockResolvedValue({ status: 'refreshed' })
  const handlers = renderNotice('relay_not_entitled')
  fireEvent.click(screen.getByTestId('relay-studio-plan-recheck'))
  await waitFor(() => expect(handlers.onRetry).toHaveBeenCalledTimes(1))
  expect(refreshAuth).toHaveBeenCalledTimes(1)
})

it('rechecks when the window regains focus, but not on every focus', async () => {
  refreshAuth.mockResolvedValue({ status: 'refreshed' })
  const handlers = renderNotice('relay_not_entitled')
  act(() => {
    window.dispatchEvent(new Event('focus'))
  })
  await waitFor(() => expect(handlers.onRetry).toHaveBeenCalledTimes(1))
  act(() => {
    window.dispatchEvent(new Event('focus'))
  })
  expect(refreshAuth).toHaveBeenCalledTimes(1)
})

it('does not retry when the account refresh fails', async () => {
  refreshAuth.mockResolvedValue({ status: 'failed' })
  const handlers = renderNotice('relay_not_entitled')
  fireEvent.click(screen.getByTestId('relay-studio-plan-recheck'))
  await waitFor(() => expect(refreshAuth).toHaveBeenCalled())
  await waitFor(() =>
    expect(screen.getByTestId('relay-studio-plan-recheck').hasAttribute('disabled')).toBe(false)
  )
  expect(handlers.onRetry).not.toHaveBeenCalled()
})
