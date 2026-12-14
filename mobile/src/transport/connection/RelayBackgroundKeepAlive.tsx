import { useEffect } from 'react'
import { AppState, Platform } from 'react-native'
import { useRpcClientContext } from './client-context'
import {
  isRelayKeepAliveEnabled,
  setRelayKeepAliveEnabled,
  shouldRunRelayForegroundService
} from './mobile-endpoint-relay-keepalive'
import {
  loadNotificationDeliveryPreferences,
  onNotificationDeliveryPreferencesSaved
} from '../../notifications/delivery-policy/notification-delivery-preferences'
import { loadPushNotificationsEnabled } from '../../storage/preferences'
import {
  startRelayForegroundService,
  stopRelayForegroundService
} from '../../../modules/apimes-relay-foreground/src'

export function RelayBackgroundKeepAlive() {
  const rpc = useRpcClientContext()
  useEffect(() => {
    if (Platform.OS !== 'android') {
      return
    }
    let disposed = false
    let appActive = AppState.currentState === 'active'
    const hostUnsubscribes = new Map<string, () => void>()
    const sync = () => {
      const relayConnected = rpc
        .getAllClients()
        .some(
          ({ client }) => client.getActivePath?.() === 'relay' && client.getState() === 'connected'
        )
      const run = shouldRunRelayForegroundService({
        platform: Platform.OS,
        enabled: isRelayKeepAliveEnabled(),
        appActive,
        relayConnected
      })
      if (run) {
        startRelayForegroundService()
      } else {
        stopRelayForegroundService()
      }
    }
    const refresh = async () => {
      const [delivery, pushEnabled] = await Promise.all([
        loadNotificationDeliveryPreferences(),
        loadPushNotificationsEnabled().catch(() => false)
      ])
      if (!disposed) {
        setRelayKeepAliveEnabled(delivery.keepRelayAliveInBackground && pushEnabled)
        sync()
      }
    }
    const trackHosts = () => {
      const hostIds = new Set(rpc.getAllClients().map(({ hostId }) => hostId))
      for (const [hostId, unsubscribe] of hostUnsubscribes) {
        if (!hostIds.has(hostId)) {
          unsubscribe()
          hostUnsubscribes.delete(hostId)
        }
      }
      for (const hostId of hostIds) {
        if (!hostUnsubscribes.has(hostId)) {
          hostUnsubscribes.set(hostId, rpc.subscribeHostState(hostId, sync))
        }
      }
      sync()
    }
    trackHosts()
    void refresh()
    const appState = AppState.addEventListener('change', (state) => {
      appActive = state === 'active'
      // Start synchronously: Android only lets an app start a foreground service right as it leaves the screen.
      sync()
      void refresh()
    })
    const unsubscribeHosts = rpc.subscribeAllHosts(trackHosts)
    const unsubscribeSaved = onNotificationDeliveryPreferencesSaved(() => void refresh())
    return () => {
      disposed = true
      appState.remove()
      unsubscribeHosts()
      unsubscribeSaved()
      for (const unsubscribe of hostUnsubscribes.values()) {
        unsubscribe()
      }
      setRelayKeepAliveEnabled(false)
      stopRelayForegroundService()
    }
  }, [rpc])
  return null
}
