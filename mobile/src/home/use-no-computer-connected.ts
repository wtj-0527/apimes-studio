import { useEffect, useRef, useState } from 'react'

const SETTLED_MS = 1_500
// A computer that is still dialing usually connects within this.
const DIALING_MS = 8_000

/**
 * Whether Home stands in for the Computers tab because no computer is connected. It follows a change
 * only once that has held, so a short drop or a slow launch never flashes the computers in and out.
 */
export function useNoComputerConnected(isConnected: boolean, isDialing: boolean): boolean {
  const [shown, setShown] = useState(false)
  const since = useRef<{ isConnected: boolean; at: number } | null>(null)
  useEffect(() => {
    if (since.current?.isConnected !== isConnected) {
      since.current = { isConnected, at: Date.now() }
    }
    if (shown === !isConnected) {
      return undefined
    }
    const held = Date.now() - since.current.at
    const wait = !isConnected && isDialing ? DIALING_MS : SETTLED_MS
    const timer = setTimeout(() => setShown(!isConnected), Math.max(0, wait - held))
    return () => clearTimeout(timer)
  }, [isConnected, isDialing, shown])
  return shown
}
