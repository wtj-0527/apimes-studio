import type * as React from 'react'
import { createTransferMeter, type TransferReading } from './transfer-meter'

const REFRESH_MS = 1000
/** A slow link can go this long between chunks, which the meter learns only while it is read. */
const REST_AFTER_QUIET_READS = 15
export const UNMEASURED: TransferReading = { speed: null, etaSeconds: null, elapsedSeconds: 0 }

/** Publishes a reading once a second while bytes arrive, and rests once they have stopped for a while. */
function createReadingClock(publish: (reading: TransferReading) => void) {
  const meter = createTransferMeter()
  let timer: ReturnType<typeof setTimeout> | undefined
  let quiet = 0
  const tick = (): void => {
    const reading = meter.read()
    publish(reading)
    quiet = reading.speed === 0 ? quiet + 1 : 0
    timer = quiet < REST_AFTER_QUIET_READS ? setTimeout(tick, REFRESH_MS) : undefined
  }
  return {
    add(bytes: number, total: number): void {
      meter.add(bytes, total)
      quiet = 0
      timer ??= setTimeout(tick, REFRESH_MS)
    },
    stop(): void {
      clearTimeout(timer)
      timer = undefined
    }
  }
}

/** Measures the counts a component is given and refreshes once a second, however often they change. */
export function createTransferReadingHook({
  useState,
  useEffect
}: Pick<typeof React, 'useState' | 'useEffect'>) {
  return function useTransferReading(bytes: number, total: number): TransferReading {
    const [reading, setReading] = useState(UNMEASURED)
    const [clock] = useState(() => createReadingClock(setReading))
    useEffect(() => clock.add(bytes, total), [clock, bytes, total])
    useEffect(() => () => clock.stop(), [clock])
    return reading
  }
}
