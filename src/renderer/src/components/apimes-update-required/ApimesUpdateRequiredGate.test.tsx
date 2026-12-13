// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import type { ApimesUpdateRequired } from '../../../../shared/apimes/apimes/apimes-update-required'
import { ApimesUpdateRequiredGate } from './ApimesUpdateRequiredGate'

let push: ((required: ApimesUpdateRequired | null) => void) | null = null
const updater = {
  getVersion: vi.fn(async () => '0.0.70'),
  check: vi.fn(async () => {}),
  download: vi.fn(async () => {}),
  quitAndInstall: vi.fn(async () => {})
}

function stubApi(initial: ApimesUpdateRequired | null): void {
  vi.stubGlobal('api', {
    ...window.api,
    updater,
    apimes: {
      getUpdateRequired: vi.fn(async () => initial),
      onUpdateRequired: (callback: (required: ApimesUpdateRequired | null) => void) => {
        push = callback
        return () => {
          push = null
        }
      }
    }
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  useAppStore.setState({ updateStatus: { state: 'idle' } })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it('renders nothing while APIMes requires nothing', async () => {
  stubApi(null)
  render(<ApimesUpdateRequiredGate />)
  await act(async () => {})
  expect(screen.queryByTestId('apimes-update-required-gate')).toBeNull()
  expect(updater.check).not.toHaveBeenCalled()
})

it('blocks the window when the heartbeat requires a newer version, and checks for it', async () => {
  stubApi(null)
  render(<ApimesUpdateRequiredGate />)
  await act(async () => {})
  await act(async () => push?.({ reason: 'min_version', minVersion: '0.0.75' }))
  expect(screen.getByTestId('apimes-update-required-gate').textContent).toContain('0.0.75')
  await waitFor(() => expect(updater.check).toHaveBeenCalledWith({ ignoreUpdateDelay: true }))
  expect(updater.check).toHaveBeenCalledTimes(1)

  act(() => useAppStore.setState({ updateStatus: { state: 'downloaded', version: '0.0.78' } }))
  fireEvent.click(screen.getByRole('button', { name: /0\.0\.78/ }))
  expect(updater.quitAndInstall).toHaveBeenCalled()

  await act(async () => push?.(null))
  expect(screen.queryByTestId('apimes-update-required-gate')).toBeNull()
})

it('sends an unofficial build to the website instead of updating it', async () => {
  stubApi({ reason: 'unofficial', minVersion: '' })
  render(<ApimesUpdateRequiredGate />)
  const gate = await screen.findByTestId('apimes-update-required-gate')
  expect(gate.textContent).toContain('not an official release')
  expect(screen.getAllByRole('button')).toHaveLength(1)
})
