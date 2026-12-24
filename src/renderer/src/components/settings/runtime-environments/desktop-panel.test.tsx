// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { DesktopPanel } from './desktop-panel'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('copies the displayed invite through the desktop bridge and reports a rejected write', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  const writeClipboardText = vi
    .fn()
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error('Clipboard unavailable'))
  const desktopRemote = vi
    .fn()
    .mockResolvedValueOnce({ enabled: true, invite: { code: 'fixture-code' } })
    .mockResolvedValue({ enabled: true, invite: { code: 'refreshed-fixture' } })
  vi.stubGlobal('api', { ui: { writeClipboardText }, runtimeEnvironments: { desktopRemote } })
  const panel = render(<DesktopPanel access={{ enabled: true }}>{null}</DesktopPanel>)
  const code = await panel.findByText('fixture-code')
  fireEvent.click(code)
  expect(writeClipboardText).toHaveBeenCalledWith('fixture-code')
  await panel.findByText('Copied')
  await act(async () => {
    await vi.advanceTimersByTimeAsync(2000)
  })
  fireEvent.click(panel.getByText('refreshed-fixture'))
  expect(writeClipboardText).toHaveBeenLastCalledWith('refreshed-fixture')
  expect((await panel.findByRole('alert')).textContent).toBe('Failed to copy pairing code')
})
