// @vitest-environment happy-dom
import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useApimesFreshQrAfterPairing } from './use-apimes-fresh-qr-after-pairing'

type Props = {
  deviceCountAtQr: number | null
  currentDeviceCount: number
  showingCode: boolean
  generateQR: () => Promise<void>
}
const use = (p: Props) =>
  useApimesFreshQrAfterPairing(p.deviceCountAtQr, p.currentDeviceCount, p.showingCode, p.generateQR)

describe('useApimesFreshQrAfterPairing', () => {
  it('shows a fresh code once a phone pairs with the one on screen', () => {
    const generateQR = vi.fn(async () => {})
    const { rerender } = renderHook((props: Props) => use(props), {
      initialProps: { deviceCountAtQr: 1, currentDeviceCount: 1, showingCode: true, generateQR }
    })
    expect(generateQR).not.toHaveBeenCalled()
    rerender({ deviceCountAtQr: 1, currentDeviceCount: 2, showingCode: true, generateQR })
    expect(generateQR).toHaveBeenCalledTimes(1)
    // Unrelated renders before the fresh code lands do not ask again.
    rerender({ deviceCountAtQr: 1, currentDeviceCount: 2, showingCode: true, generateQR })
    expect(generateQR).toHaveBeenCalledTimes(1)
    // The fresh code re-counts; the next phone triggers the next one.
    rerender({ deviceCountAtQr: 2, currentDeviceCount: 2, showingCode: true, generateQR })
    rerender({ deviceCountAtQr: 2, currentDeviceCount: 3, showingCode: true, generateQR })
    expect(generateQR).toHaveBeenCalledTimes(2)
  })

  it('leaves the pane alone without a code on screen', () => {
    const generateQR = vi.fn(async () => {})
    renderHook(() =>
      use({ deviceCountAtQr: 1, currentDeviceCount: 2, showingCode: false, generateQR })
    )
    expect(generateQR).not.toHaveBeenCalled()
  })
})
