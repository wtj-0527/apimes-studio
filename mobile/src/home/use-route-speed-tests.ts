import { SpeedCooldowns } from '../../../src/shared/apimes/speed-cooldowns'
import { useEffect, useRef, useState, type ReactElement } from 'react'
import {
  loadP2pDiagnosticsRecords,
  type P2pDiagnosticsRecord
} from '../diagnostics/p2p/p2p-diagnostics-records'
import { testRelaySpeed, type RelaySpeed } from '../diagnostics/p2p/relay-speed-test'
import { useP2pDiagnosticsRunner } from '../diagnostics/p2p/use-p2p-diagnostics-runner'
import type { HomeHostRoute } from './use-home-host-routes'

export type TestedRoute = 'p2p' | 'relay'
export type RouteSpeedTests = {
  /** Draws nothing; the P2P test runs in it. */
  page: ReactElement | null
  records: readonly P2pDiagnosticsRecord[]
  relay: Readonly<Record<string, RelaySpeed>>
  running: { key: string; route: TestedRoute } | null
  cooldowns: SpeedCooldowns
  test: (row: HomeHostRoute, route: TestedRoute) => void
}

/** One speed test at a time for every computer in the routes sheet. */
export function useRouteSpeedTests(open: boolean): RouteSpeedTests {
  const runner = useP2pDiagnosticsRunner()
  const [records, setRecords] = useState<P2pDiagnosticsRecord[]>([])
  const [relay, setRelay] = useState<Record<string, RelaySpeed>>({})
  const [running, setRunning] = useState<RouteSpeedTests['running']>(null)
  const [cooldowns, setCooldowns] = useState(() => new SpeedCooldowns())
  const active = useRef<AbortController | null>(null)
  useEffect(() => {
    if (!open) {
      return
    }
    let stale = false
    void loadP2pDiagnosticsRecords().then((saved) => {
      if (!stale) {
        setRecords(saved)
      }
    })
    return () => {
      stale = true
      active.current?.abort()
    }
  }, [open])
  const waiting = cooldowns.waiting
  useEffect(() => {
    function tick() {
      const now = performance.now()
      setCooldowns((old) => old.tick(now))
    }
    if (!waiting) {
      return
    }
    const timer = setInterval(tick, 1000)
    return () => clearInterval(timer)
  }, [waiting])

  const run = async (row: HomeHostRoute, route: TestedRoute): Promise<void> => {
    if (active.current || cooldowns.remaining(row.key, route) > 0) {
      return
    }
    const controller = new AbortController()
    active.current = controller
    setRunning({ key: row.key, route })
    try {
      if (route === 'relay') {
        const result = await testRelaySpeed(row.id, controller.signal)
        if (!controller.signal.aborted) {
          setRelay((old) => ({ ...old, [row.key]: result }))
        }
      } else if (row.client) {
        const record = await runner.run(row.client, 'manual', row.key, false)
        setRecords((old) => [...old, record])
      }
    } catch {
      if (route === 'relay' && !controller.signal.aborted) {
        setRelay((old) => ({ ...old, [row.key]: { ok: false, reason: 'down' } }))
      }
    } finally {
      active.current = null
      setRunning(null)
      const now = performance.now()
      setCooldowns((old) => old.start(row.key, route, now))
    }
  }
  return {
    page: runner.page,
    records,
    relay,
    running,
    cooldowns,
    test: (row, route) => void run(row, route)
  }
}
