import AsyncStorage from '@react-native-async-storage/async-storage'
import { appItem } from '../../storage/app-storage-names'
import type { RoutePreferences } from './peer-route-policy'

export type RouteSettings = RoutePreferences & { consent: boolean }
const key = appItem('connection.routes.v1')
const legacy = appItem('downloads.stunConsent.v1')
let settings: RouteSettings | null = null
let pending: Promise<void> | undefined
const watchers = new Set<() => void>()
export function onRoutesChanged(fn: () => void) {
  watchers.add(fn)
  return () => {
    watchers.delete(fn)
  }
}
export function routeSettings() {
  return settings
}
function publish(value: RouteSettings) {
  settings = value
  for (const fn of watchers) {
    fn()
  }
}
export function loadRoutes() {
  pending ??= Promise.all([AsyncStorage.getItem(key), AsyncStorage.getItem(legacy)])
    .then(([raw, old]) => {
      if (raw === null) {
        publish({ direct: true, relay: true, p2p: old !== 'no', consent: false })
        return
      }
      const saved: unknown = JSON.parse(raw)
      if (!saved || typeof saved !== 'object') {
        throw new Error('Invalid connection settings')
      }
      publish({
        direct: 'direct' in saved && saved.direct === true,
        relay: 'relay' in saved && saved.relay === true,
        p2p: 'p2p' in saved && saved.p2p === true,
        consent: 'consent' in saved && saved.consent === true
      })
    })
    .catch(() => {
      pending = undefined
      publish({ direct: false, relay: false, p2p: false, consent: false })
    })
  return pending
}
let saving = Promise.resolve()
export function saveRoutes(next: RouteSettings) {
  publish(next)
  const write = saving.then(() => AsyncStorage.setItem(key, JSON.stringify(next)))
  saving = write.catch(() => {})
  return write
}
