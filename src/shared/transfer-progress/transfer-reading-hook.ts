import type * as React from 'react'
import { createTransferMeter, type TransferReading } from './transfer-meter'

const REFRESH_MS = 1000
export const UNMEASURED: TransferReading = { speed: null, etaSeconds: null, elapsedSeconds: 0 }

/** Measures the counts a component is given and refreshes once a second, however often they change. */
export function createTransferReadingHook({
  useState,
  useEffect
}: Pick<typeof React, 'useState' | 'useEffect'>) {
  return function useTransferReading(bytes: number, total: number): TransferReading {
    const [meter] = useState(() => createTransferMeter())
    const [reading, setReading] = useState(UNMEASURED)
    useEffect(() => meter.add(bytes, total), [meter, bytes, total])
    useEffect(() => {
      // A silent connection sends no progress, so the clock notices the stall.
      const timer = setInterval(() => setReading(meter.read()), REFRESH_MS)
      return () => clearInterval(timer)
    }, [meter])
    return reading
  }
}
