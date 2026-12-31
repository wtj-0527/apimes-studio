// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { PairedMobileDevice } from '@/components/mobile/paired-mobile-devices'
import { PAIRING_OFFER_REFRESH_LEAD_MS } from '@/components/mobile/use-pairing-offer-expiry'
import { useUsedPairingCodeReplacement } from './use-used-pairing-code-replacement'

const NOW = Date.UTC(2026, 11, 31)
const HOUR = 60 * 60_000
const phone = (deviceId: string): PairedMobileDevice => ({
  deviceId,
  name: deviceId,
  pairedAt: NOW,
  lastSeenAt: NOW
})

// Stands in for the pane: a new code comes with its own id and a later expiry.
function pane(code: { deviceId: string | null; expiresAt: number | null }) {
  const refresh = vi.fn(async (_fromExpiry: boolean) => {})
  const loadDevices = async (): Promise<void> => {}
  const view = renderHook(
    (props: typeof code & { devices: PairedMobileDevice[] }) =>
      useUsedPairingCodeReplacement({ ...props, loading: false, loadDevices, refresh }),
    { initialProps: { ...code, devices: [phone('old')] } }
  )
  return { ...view, refresh }
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW })
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
})
afterEach(() => {
  vi.useRealTimers()
})
const settle = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms))

it('replaces a scanned code once, then once more for the next phone', async () => {
  const { rerender, refresh } = pane({ deviceId: 'code-1', expiresAt: NOW + HOUR })
  await settle()
  expect(refresh).not.toHaveBeenCalled()

  const one = [phone('old'), phone('new-1')]
  rerender({ deviceId: 'code-1', expiresAt: NOW + HOUR, devices: one })
  await settle()
  expect(refresh.mock.calls).toEqual([[false]])

  rerender({ deviceId: 'code-2', expiresAt: NOW + HOUR, devices: one })
  await settle(5_000)
  expect(refresh).toHaveBeenCalledTimes(1)

  rerender({ deviceId: 'code-2', expiresAt: NOW + HOUR, devices: [...one, phone('new-2')] })
  await settle()
  expect(refresh).toHaveBeenCalledTimes(2)
})

it('asks for no code while none is shown', async () => {
  const { rerender, refresh } = pane({ deviceId: null, expiresAt: null })
  rerender({ deviceId: null, expiresAt: null, devices: [phone('old'), phone('new-1')] })
  await settle(5_000)
  expect(refresh).not.toHaveBeenCalled()
})

it('replaces an unscanned code when it runs out, not before', async () => {
  const { refresh } = pane({
    deviceId: 'code-1',
    expiresAt: NOW + PAIRING_OFFER_REFRESH_LEAD_MS + 10_000
  })
  await settle(9_000)
  expect(refresh).not.toHaveBeenCalled()
  await settle(1_000)
  expect(refresh.mock.calls).toEqual([[true]])
})
