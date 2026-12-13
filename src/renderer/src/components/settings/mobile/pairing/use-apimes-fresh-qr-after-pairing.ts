// APIMes fork layer: a pairing code is single use (the phone swaps it for its own token,
// main/runtime/rpc/server/pairing/pairing-ticket-exchange.ts), so once a phone pairs the code on
// screen is spent. Show a fresh one right away instead of leaving the spent one up until it expires.
import { useEffect, useRef } from 'react'

export function useApimesFreshQrAfterPairing(
  deviceCountAtQr: number | null,
  currentDeviceCount: number,
  showingCode: boolean,
  generateQR: () => Promise<void>
): void {
  const generate = useRef(generateQR)
  useEffect(() => {
    generate.current = generateQR
  })
  // generateQR re-counts the devices, which clears `paired`: one fresh code per pairing.
  const paired = showingCode && deviceCountAtQr !== null && currentDeviceCount > deviceCountAtQr
  useEffect(() => {
    if (paired) {
      void generate.current()
    }
  }, [paired])
}
