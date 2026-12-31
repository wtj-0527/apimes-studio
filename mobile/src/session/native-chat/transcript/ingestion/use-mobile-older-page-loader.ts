import { useCallback, useRef, useState, useEffect } from 'react'
import { RPC_REQUEST_MIN_ACK_MS } from '../../../../transport/rpc/rpc-request-budget'

/** One tap's whole wait, connect included, shared by every page it reads. */
export const OLDER_PAGE_BUDGET_MS = 15_000
/** Bounds the pages one tap reads past pages that draw nothing. */
export const OLDER_PAGES_PER_TAP = 8

/** 200 rows of tool output can outlast the budget at 512 kbps; 40 fit there, and 10 fit at 128 kbps. */
export const OLDER_PAGE_ROWS = 40
const OLDER_PAGE_ROWS_AFTER_FAILURE = 10
const OLDER_PAGE_ROWS_PAST_UNDRAWN = 200

export type OlderPageStep = 'drew' | 'drew-nothing' | 'end' | 'failed' | 'unavailable'

export type OlderPagePhase = 'idle' | 'loading' | 'failed' | 'unavailable'

export type OlderPageReader = (request: {
  timeoutMs: number
  /** Rows to ask for: fewer after a failure, more past pages that drew nothing. */
  rows: number
  isCurrent: () => boolean
}) => Promise<OlderPageStep>

function rowsAfter(step: OlderPageStep, rows: number): number {
  switch (step) {
    case 'failed':
      return OLDER_PAGE_ROWS_AFTER_FAILURE
    case 'drew-nothing':
      return Math.min(rows * 5, OLDER_PAGE_ROWS_PAST_UNDRAWN)
    case 'drew':
    case 'end':
      return Math.min(rows * 2, OLDER_PAGE_ROWS)
    case 'unavailable':
      return rows
  }
}

// Own settlement and supersession together so either path clears paging progress.
export function useMobileOlderPageLoader(source: {
  client: object | null
  /** The chat whose window the reads extend. */
  identity: string | null
  connected: boolean
}): {
  phase: OlderPagePhase
  load: (reader: OlderPageReader, maxPages?: number) => void
  /** The window the read was for is gone: ends it silently and clears the spinner and the line. */
  supersede: (options?: { keepLoading: boolean }) => void
} {
  const { client, identity, connected } = source
  const [phase, setPhaseState] = useState<OlderPagePhase>('idle')
  const phaseRef = useRef<OlderPagePhase>('idle')
  // Only the running read's token may settle the phase, so a superseded read's late reply can't.
  const tokenRef = useRef<object | null>(null)
  const rowsRef = useRef(OLDER_PAGE_ROWS)
  // A returned connection resumes a stopped read once; only a page that lands or a tap earns another.
  const resumedRef = useRef(false)

  const setPhase = useCallback((next: OlderPagePhase) => {
    phaseRef.current = next
    setPhaseState(next)
  }, [])

  const load = useCallback(
    (reader: OlderPageReader, maxPages = OLDER_PAGES_PER_TAP) => {
      // History that can't be read stays so until the window is replaced, whatever re-triggers a read.
      if (tokenRef.current || phaseRef.current === 'unavailable') {
        return
      }
      if (phaseRef.current === 'failed') {
        // Nothing reads on by itself after a failure, so this is the reader's tap.
        resumedRef.current = false
      }
      const token = {}
      tokenRef.current = token
      setPhase('loading')
      const isCurrent = (): boolean => tokenRef.current === token
      const deadline = Date.now() + OLDER_PAGE_BUDGET_MS
      void (async (): Promise<OlderPageStep> => {
        let step: OlderPageStep = 'drew-nothing'
        for (let page = 0; page < maxPages && step === 'drew-nothing'; page += 1) {
          const timeoutMs = deadline - Date.now()
          // Too little left to be answered: what landed stays, and the next tap reads on.
          if (!isCurrent() || timeoutMs < RPC_REQUEST_MIN_ACK_MS) {
            return 'end'
          }
          step = await reader({ timeoutMs, rows: rowsRef.current, isCurrent })
          if (isCurrent()) {
            rowsRef.current = rowsAfter(step, rowsRef.current)
          }
        }
        return step
      })()
        // Contain fire-and-forget page failures rather than leaking transport rejections.
        .catch((): OlderPageStep => {
          if (isCurrent()) {
            rowsRef.current = OLDER_PAGE_ROWS_AFTER_FAILURE
          }
          return 'failed'
        })
        .then((step) => {
          if (isCurrent()) {
            tokenRef.current = null
            const stopped = step === 'failed' || step === 'unavailable'
            if (!stopped) {
              resumedRef.current = false
            }
            setPhase(stopped ? step : 'idle')
          }
        })
    },
    [setPhase]
  )

  const supersede = useCallback(
    (options?: { keepLoading: boolean }) => {
      if (options?.keepLoading && tokenRef.current) {
        return
      }
      tokenRef.current = null
      setPhase('idle')
    },
    [setPhase]
  )

  useEffect(
    () => () => {
      rowsRef.current = OLDER_PAGE_ROWS
      resumedRef.current = false
      supersede()
    },
    [client, identity, supersede]
  )

  useEffect(() => {
    if (!connected) {
      return
    }
    // Back to idle, the list asks again only if the reader is still near its top.
    if (
      (phaseRef.current === 'failed' || phaseRef.current === 'unavailable') &&
      !resumedRef.current
    ) {
      resumedRef.current = true
      setPhase('idle')
    }
    return () => {
      if (tokenRef.current) {
        tokenRef.current = null
        rowsRef.current = OLDER_PAGE_ROWS_AFTER_FAILURE
        setPhase('failed')
      }
    }
  }, [connected, setPhase])

  return { phase, load, supersede }
}
