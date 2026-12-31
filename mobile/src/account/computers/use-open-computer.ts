import { useCallback, useEffect, useRef, useState } from 'react'
import type { ListedComputer } from '../../../../src/shared/connector-computer-contract'
import { useRpcClientContext } from '../../transport/connection/client-context'
import type { OpenRefusal } from './computers-service'
import {
  openListedComputer,
  openRefusedComputer,
  type AskSame,
  type HostConnections,
  type RefusedComputer
} from './open-listed-computer'
import { phoneComputers, type OnAsked, type OpenResult } from './phone-computers'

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
  /** Asks whether it is the computer an old entry named `name` stands for. */
  same?: { name: string; answer: (yes: boolean) => void }
}

type Context = {
  computers: typeof phoneComputers
  connections: HostConnections
  signal: AbortSignal
  onAsked: OnAsked
  askSame: AskSame
}

/** Opens one of the account's computers, and what to show meanwhile. */
export function useOpenComputer(
  onOpened: (hostId: string) => void,
  onUnlisted: () => void
): {
  opening: OpeningComputer | null
  open: (computer: ListedComputer) => void
  /** Asks one that refuses this phone to pair again. */
  repair: (computer: RefusedComputer) => void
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

  const run = useCallback(
    (
      { name, publicKey }: Pick<ListedComputer, 'name' | 'publicKey'>,
      start: (context: Context) => Promise<OpenResult | { status: 'unlisted' }>
    ) => {
      if (runningFor.current === publicKey) {
        return
      }
      running.current?.abort()
      runningFor.current = publicKey
      const asking = new AbortController()
      running.current = asking
      const show = (next: Omit<OpeningComputer, 'name'>) => {
        if (running.current === asking) {
          setOpening({ name, ...next })
        }
      }
      show({ digits: null, refusal: null })
      let timer: ReturnType<typeof setTimeout> | undefined
      void start({
        computers: phoneComputers,
        connections,
        signal: asking.signal,
        askSame: (old) =>
          new Promise((resolve) => {
            asking.signal.addEventListener('abort', () => resolve(false))
            const answer = (yes: boolean) => {
              show({ digits: null, refusal: null })
              resolve(yes)
            }
            show({ digits: null, refusal: null, same: { name: old, answer } })
          }),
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
          } else if (result.status === 'unlisted') {
            close()
            onUnlisted()
          } else {
            runningFor.current = null
            show({ digits: null, refusal: result.status })
          }
        })
    },
    [close, connections, onOpened, onUnlisted]
  )
  const open = useCallback(
    (computer: ListedComputer) => run(computer, (context) => openListedComputer(computer, context)),
    [run]
  )
  const repair = useCallback(
    (computer: RefusedComputer) =>
      run({ name: computer.name, publicKey: computer.publicKeyB64 }, (context) =>
        openRefusedComputer(computer, context)
      ),
    [run]
  )
  return { opening, open, repair, close }
}
