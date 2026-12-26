import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { AppState } from 'react-native'
import { loadHostCatalog } from '../host-catalog/host-store'
import {
  getHostListLoadRevision,
  subscribeHostListLoadRevision
} from '../host-catalog/host-list-load-sharing'
import { useShareTargets } from './use-share-targets'
import type { HostCatalogEntry } from '../host-catalog/host-profile'
import { sortHostsForDisplay } from '../host-catalog/host-catalog-selection'
import { publishSnapshot } from './inbox'
import { snapshotHosts } from './share-snapshot'
import type { Target } from './model'

const empty: Target[] = []
export function ShareSnapshot() {
  const revision = useSyncExternalStore(subscribeHostListLoadRevision, getHostListLoadRevision)
  const [catalog, setCatalog] = useState<{
    revision: number
    hosts: Pick<HostCatalogEntry, 'id' | 'name' | 'lastConnected' | 'credentialStatus'>[]
  }>()
  useEffect(() => {
    let live = true
    void loadHostCatalog()
      .then((rows) => {
        if (live) {
          setCatalog({
            revision,
            hosts: rows.map(({ id, name, lastConnected, credentialStatus }) => ({
              id,
              name,
              lastConnected,
              credentialStatus
            }))
          })
        }
      })
      .catch(() => console.warn('[share] catalog unavailable'))
    return () => {
      live = false
    }
  }, [revision])
  const hosts = useMemo(() => catalog?.hosts ?? [], [catalog])
  const { targets, states, loading } = useShareTargets(hosts, empty, [], true)
  const online = hosts.filter((h) => states[h.id] === 'connected').map((h) => h.id)
  const order = new Map(sortHostsForDisplay(hosts, states).map((host, i) => [host.id, i]))
  const json = JSON.stringify(
    snapshotHosts(hosts, targets, online, 0).map((host) => ({
      ...host,
      displayIndex: order.get(host.id)
    }))
  )
  const connected = JSON.stringify(online)
  useEffect(() => {
    if (catalog?.revision !== revision) {
      return
    }
    const save = () => {
      if (getHostListLoadRevision() !== revision) {
        return
      }
      const active: string[] = JSON.parse(connected)
      const data: ReturnType<typeof snapshotHosts> = JSON.parse(json)
      void publishSnapshot(
        data.map((h) => ({ ...h, updated: active.includes(h.id) ? Date.now() : 0 }))
      ).catch(() => console.warn('[share] snapshot write failed'))
    }
    const timer = setTimeout(save, loading ? 1300 : 400)
    const listener = AppState.addEventListener('change', (state) => {
      if (state !== 'active') {
        save()
      }
    })
    return () => {
      clearTimeout(timer)
      listener.remove()
    }
  }, [json, connected, catalog, revision, loading])
  return null
}
