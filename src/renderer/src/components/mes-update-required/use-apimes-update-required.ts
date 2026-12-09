import { useEffect, useState } from 'react'
import type { ApimesUpdateRequired } from '../../../../shared/mes/apimes/apimes-update-required'

/** Mes fork layer: what APIMes requires before this install keeps working (null = nothing), from
 *  the heartbeat answers main receives. */
export function useApimesUpdateRequired(): ApimesUpdateRequired | null {
  const [required, setRequired] = useState<ApimesUpdateRequired | null>(null)
  useEffect(() => {
    const api = window.api.mesApimes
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
