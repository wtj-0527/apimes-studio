// APIMes fork layer: the Studio subscription is bought in the browser, so a relay refused for a
// missing plan rechecks the account when the user comes back, instead of waiting for the hourly
// capability refresh. A refresh whose flags changed already reconciles the relay in main; the
// retry then mints a fresh pairing code against it.
import { useCallback, useEffect, useRef, useState } from 'react'

const FOCUS_RECHECK_MIN_GAP_MS = 15_000

export function useStudioPlanRecheck(
  enabled: boolean,
  onRetry: () => void
): { checking: boolean; recheck: () => void } {
  const [checking, setChecking] = useState(false)
  const inflight = useRef(false)
  const lastAt = useRef(0)
  const retry = useRef(onRetry)
  useEffect(() => {
    retry.current = onRetry
  }, [onRetry])

  const recheck = useCallback(() => {
    if (inflight.current) {
      return
    }
    inflight.current = true
    lastAt.current = Date.now()
    setChecking(true)
    void window.api.orcaProfiles
      .refreshAuth()
      .then(
        (result) => {
          if (result.status === 'refreshed') {
            retry.current()
          }
        },
        () => undefined
      )
      .finally(() => {
        inflight.current = false
        setChecking(false)
      })
  }, [])

  useEffect(() => {
    if (!enabled) {
      return
    }
    const onFocus = (): void => {
      if (Date.now() - lastAt.current >= FOCUS_RECHECK_MIN_GAP_MS) {
        recheck()
      }
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [enabled, recheck])

  return { checking, recheck }
}
