import { useCallback, useEffect, useRef, useState } from 'react'
import type { ListedComputer } from '../../../../src/shared/connector-computer-contract'
import { refusalOf, type OpenRefusal } from './computers-service'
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
      const askComputer = async () => {
        // A computer paired by code opens even while the list says it can't be opened by sign-in.
        const known = await phoneComputers.known(computer)
        if (known) {
          return known
        }
        if (computer.unavailable) {
          return { status: refusalOf(computer.unavailable) }
        }
        if (!computer.online) {
          return { status: 'offline' as const }
        }
        return phoneComputers.open(computer, asking.signal, (digits) => {
          clearTimeout(timer)
          timer = setTimeout(() => show({ digits, refusal: null }), DIGITS_AFTER_MS)
        })
      }
      void askComputer()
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
    [close, onOpened]
  )
  return { opening, open, close }
}
