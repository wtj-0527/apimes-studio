// APIMes fork layer: with the dev-only switch on, tests P2P when the app comes to the foreground,
// at most once an hour, against the first paired computer. Renders nothing between runs.
import { useEffect, useState } from 'react'
import { AppState } from 'react-native'
import { loadHosts } from '../../host-catalog/host-store'
import { useHostClient } from '../../transport/connection/host-client-hooks'
import { loadP2pDiagnosticsAuto, loadP2pDiagnosticsRecords } from './p2p-diagnostics-records'
import { useP2pDiagnosticsRunner } from './use-p2p-diagnostics-runner'

const MIN_INTERVAL_MS = 60 * 60 * 1000

async function dueHostId(): Promise<string | null> {
  if (!(await loadP2pDiagnosticsAuto())) {
    return null
  }
  const records = await loadP2pDiagnosticsRecords()
  const last = records.at(-1)?.at ?? 0
  if (Date.now() - last < MIN_INTERVAL_MS) {
    return null
  }
  return (await loadHosts())[0]?.id ?? null
}

export function P2pDiagnosticsAutoRunner() {
  const [hostId, setHostId] = useState<string | null>(null)
  const { client } = useHostClient(hostId ?? undefined)
  const runner = useP2pDiagnosticsRunner()

  useEffect(() => {
    const check = () => {
      void dueHostId().then((due) => {
        if (due) {
          setHostId((current) => current ?? due)
        }
      })
    }
    check()
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        check()
      }
    })
    return () => subscription.remove()
  }, [])

  useEffect(() => {
    if (hostId === null || client === null) {
      return
    }
    void runner.run(client, 'foreground').finally(() => setHostId(null))
  }, [hostId, client])

  return runner.page
}
