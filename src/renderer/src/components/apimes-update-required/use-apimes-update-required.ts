import { useEffect, useState } from 'react'
import type { ApimesUpdateRequired } from '../../../../shared/apimes/apimes/apimes-update-required'

/** APIMes fork layer: what APIMes requires before this install keeps working (null = nothing), from
 *  the heartbeat answers main receives. */
export function useApimesUpdateRequired(): ApimesUpdateRequired | null {
  const [required, setRequired] = useState<ApimesUpdateRequired | null>(null)
  useEffect(() => {
    const api = window.api.apimes
    if (!api?.getUpdateRequired) {
      return
    }
    let live = true
    const stop = api.onUpdateRequired((next) => {
      if (live) {
        setRequired(next)
      }
    })
    void api
      .getUpdateRequired()
      .then((next) => {
        if (live) {
          setRequired(next)
        }
      })
      .catch(() => {})
    return () => {
      live = false
      stop()
    }
  }, [])
  return required
}
