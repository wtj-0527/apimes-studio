import AsyncStorage from '@react-native-async-storage/async-storage'
import { appItem } from '../../storage/app-storage-names'
import { decodeRoutes, type RoutePreferences } from './peer-route-policy'

export type RouteSettings = RoutePreferences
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
    .then(([raw, old]) => publish(decodeRoutes(raw, old)))
    .catch(() => {
      pending = undefined
      publish({ direct: false, relay: false, p2p: false })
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
