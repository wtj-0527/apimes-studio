import { useCallback, useEffect, useRef, useState } from 'react'
import type { ListedComputer } from '../../../../src/shared/connector-computer-contract'
import { useRpcClientContext } from '../../transport/connection/client-context'
import type { OpenRefusal } from './computers-service'
import { openListedComputer } from './open-listed-computer'
import { phoneComputers } from './phone-computers'

// A phone allowed before is let in at once; the digits only matter when a person must look.
const DIGITS_AFTER_MS = 1_500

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

  const close = useCallback(() => {
    running.current?.abort()
    running.current = null
    setOpening(null)
  }, [])
  useEffect(() => () => running.current?.abort(), [])

  const open = useCallback(
    (computer: ListedComputer) => {
      running.current?.abort()
      const { name } = computer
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
        onAsked: (digits) => {
          clearTimeout(timer)
          timer = setTimeout(() => show({ digits, refusal: null }), DIGITS_AFTER_MS)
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
            show({ digits: null, refusal: result.status })
          }
        })
    },
    [close, connections, onOpened]
  )
  return { opening, open, close }
}
