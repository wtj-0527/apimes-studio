import { useEffect, useRef, useState } from 'react'
import { useAppActive } from '../../hooks/use-now'
import { useHostClient } from '../../transport/connection/host-client-hooks'
import type { OutputVolume } from '../../../../src/shared/diagnostics/output-volume'
import { monitorComputer, type Sample, type Failure } from './computer-monitor'
import { ComputerMeters } from './ComputerMeters'

export function ComputerMonitor(props: { active: boolean; connected: boolean; hostId: string }) {
  const { client } = useHostClient(props.hostId, { passive: true })
  const foreground = useAppActive()
  const enabled = foreground && props.active && props.connected
  const [samples, setSamples] = useState<Sample[]>([])
  const [failure, setFailure] = useState<Failure>()
  const [volume, setVolume] = useState<OutputVolume | Failure>()
  const session = useRef<ReturnType<typeof monitorComputer> | null>(null)
  useEffect(() => {
    if (!enabled || !client) {
      return
    }
    const current = monitorComputer(
      client,
      (value) => {
        if (typeof value === 'string') {
          setFailure(value)
          return
        }
        setFailure(undefined)
        setSamples((old) => [...old.filter((sample) => value.at - sample.at <= 300000), value])
      },
      setVolume
    )
    session.current = current
    return () => {
      session.current = null
      current.stop()
    }
  }, [enabled, client])
  return (
    <ComputerMeters
      samples={samples}
      failure={failure}
      connected={props.connected}
      volume={volume}
      change={(patch, final) => {
        if (!session.current) {
          return
        }
        setVolume((old) => (old && typeof old === 'object' ? { ...old, ...patch } : old))
        session.current.change(patch, final)
      }}
    />
  )
}
