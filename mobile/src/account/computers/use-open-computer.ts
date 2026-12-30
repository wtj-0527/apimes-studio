import { useCallback, useEffect, useRef, useState } from 'react'
import type { ListedComputer } from '../../../../src/shared/connector-computer-contract'
import { useRpcClientContext } from '../../transport/connection/client-context'
import type { OpenRefusal } from './computers-service'
import { openListedComputer } from './open-listed-computer'
import { phoneComputers } from './phone-computers'

// A phone allowed before is let in at once; the digits only matter when a person must look.
const DIGITS_AFTER_MS = 1_500
// Its person said yes a moment ago, so digits now would ask them for a second look too early.
const DIGITS_AFTER_YES_MS = 8_000

export type OpeningComputer = {
  name: string
  /** The number that computer shows too, once it is taking a while. */
  digits: string | null
  /** Why it didn't open; null while it is still being asked. */
  refusal: Exclude<OpenRefusal, 'cancelled'> | null
}

/** Opens one of the account's computers, and what to show meanwhile. */
export function useOpenComputer(onOpened: (hostId: string) => void): {
  opening: OpeningComputer | null
  open: (computer: ListedComputer) => void
  close: () => void
} {
  const connections = useRpcClientContext()
  const [opening, setOpening] = useState<OpeningComputer | null>(null)
  const running = useRef<AbortController | null>(null)
  const runningFor = useRef<string | null>(null)

  const close = useCallback(() => {
    running.current?.abort()
    running.current = null
    runningFor.current = null
    setOpening(null)
  }, [])
  useEffect(() => () => running.current?.abort(), [])

  const open = useCallback(
    (computer: ListedComputer) => {
      const { name, computerId } = computer
      if (runningFor.current === computerId) {
        return
      }
      running.current?.abort()
      runningFor.current = computerId
      const asking = new AbortController()
      running.current = asking
      const show = (next: Omit<OpeningComputer, 'name'>) => {
        if (running.current === asking) {
          setOpening({ name, ...next })
        }
      }
      show({ digits: null, refusal: null })
      let timer: ReturnType<typeof setTimeout> | undefined
      void openListedComputer(computer, {
        computers: phoneComputers,
        connections,
        signal: asking.signal,
        onAsked: (digits, allowed) => {
          clearTimeout(timer)
          if (digits === null) {
            return show({ digits, refusal: null })
          }
          timer = setTimeout(
            () => show({ digits, refusal: null }),
            allowed ? DIGITS_AFTER_YES_MS : DIGITS_AFTER_MS
          )
        }
      })
        .catch(() => ({ status: 'failed' as const }))
        .then((result) => {
          clearTimeout(timer)
          if (running.current !== asking) {
            return
          }
          if (result.status === 'opened') {
            close()
            onOpened(result.hostId)
          } else if (result.status === 'cancelled') {
            close()
          } else {
            runningFor.current = null
            show({ digits: null, refusal: result.status })
          }
        })
    },
    [close, connections, onOpened]
  )
  return { opening, open, close }
}
