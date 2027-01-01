import { useEffect, useState } from 'react'
import type { ComputerAwakeStatus } from '#shared/app-lifecycle/computer-awake-mode'

const INACTIVE_STATUS: ComputerAwakeStatus = {
  mode: 'off',
  active: false
}

export function useComputerAwakeStatus(): ComputerAwakeStatus {
  const [serviceStatus, setServiceStatus] = useState<ComputerAwakeStatus>(INACTIVE_STATUS)

  useEffect(() => {
    let mounted = true
    let received = false
    const unsubscribe = window.api.agentAwake.onChanged((status) => {
      if (mounted) {
        received = true
        setServiceStatus(status)
      }
    })
    void window.api.agentAwake
      .getStatus()
      .then((status) => {
        if (mounted && !received) {
          setServiceStatus(status)
        }
      })
      .catch(() => {})
    return () => {
      mounted = false
      unsubscribe()
    }
  }, [])

  return serviceStatus
}
