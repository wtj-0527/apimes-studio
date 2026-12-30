import { AppState, Platform } from 'react-native'
import { relayForegroundService } from '../../../modules/apimes-relay-foreground/src'
import { subscribeConnectionRevival } from '../../diagnostics/connection/connection-revival-signal'
import { translate } from '../../i18n/mobile-i18n'
import { loadNotificationDeliveryPreferences } from '../../notifications/delivery-policy/notification-delivery-preferences'
import { getNotificationPermissionState } from '../../notifications/delivery-policy/notification-permissions'
import { loadPushNotificationsEnabled } from '../../storage/preferences'
import { backgroundKeptHosts } from './background-kept-hosts'
import { connectivityHandoffs } from './connectivity-handoff'
import type { StableLogicalRpcClient } from './stable-logical-rpc-client'

// The relay drops a phone silent for 5 minutes, and Android may fire an inexact alarm 75% late.
const CHECK_EVERY_MS = 150_000
const FIRST_RETRY_MS = 60_000
// Past this a computer is taken to be off: push still delivers, and the next open reconnects.
export const KEPT_HOST_GIVE_UP_MS = 15 * 60_000
const CHECK_WINDOW_MS = 12_000
const CHECK_VERDICT_MS = 10_000
const RECOVERY_WINDOW_MS = 30_000

type KeptHost = {
  client: Pick<StableLogicalRpcClient, 'getState' | 'getLastInboundAt'>
  lostAt: number | null
  stopWatching: () => void
  onGivenUp: () => void
}

const hosts = new Map<string, KeptHost>()
let enabled = false
let retries = 0
let refreshes = 0

/** Keeps a connected computer's connection past the app leaving the screen; false leaves the usual grace period. */
export function keepInBackground(
  hostId: string,
  client: Pick<StableLogicalRpcClient, 'getState' | 'getLastInboundAt' | 'onStateChange'>,
  onGivenUp: () => void
): boolean {
  if (hosts.has(hostId)) {
    return true
  }
  if (!enabled || client.getState() !== 'connected' || !startService()) {
    return false
  }
  const host: KeptHost = { client, lostAt: null, stopWatching: () => {}, onGivenUp }
  hosts.set(hostId, host)
  backgroundKeptHosts.add(hostId)
  host.stopWatching = client.onStateChange((state) => {
    if (state === 'connected') {
      host.lostAt = null
      scheduleTick()
    } else if (host.lostAt === null) {
      host.lostAt = Date.now()
      retries = 0
      recover()
      scheduleTick()
    }
  })
  // Lets a route change begun on screen finish or time out instead of holding a second connection.
  runKeptTimers(RECOVERY_WINDOW_MS)
  scheduleTick()
  return true
}

/** The app is back, or the client closed. True when the connection had been kept. */
export function stopKeeping(hostId: string): boolean {
  const host = hosts.get(hostId)
  if (!host) {
    return false
  }
  hosts.delete(hostId)
  backgroundKeptHosts.delete(hostId)
  host.stopWatching()
  if (hosts.size === 0) {
    relayForegroundService?.stop()
  }
  return true
}

/** Lets JS timers run for a moment while a connection is kept; React Native freezes them in the background. */
export function runKeptTimers(durationMs: number): void {
  if (hosts.size > 0) {
    relayForegroundService?.runTimers(durationMs)
  }
}

/** Reads the setting again. It only applies while alerts are on, as that is what the connection is kept for. */
export async function refreshBackgroundKeepAlive(): Promise<void> {
  if (!relayForegroundService) {
    return
  }
  const refresh = ++refreshes
  const [delivery, push, permission] = await Promise.all([
    loadNotificationDeliveryPreferences(),
    loadPushNotificationsEnabled().catch(() => false),
    getNotificationPermissionState().catch(() => null)
  ])
  if (refresh !== refreshes) {
    return
  }
  enabled = delivery.keepRelayAliveInBackground && push && permission?.granted === true
  if (!enabled) {
    giveUpAll()
  }
}

export function startBackgroundKeepAlive(): () => void {
  if (Platform.OS !== 'android' || !relayForegroundService) {
    return () => {}
  }
  // A JS reload can leave the last run's service up.
  relayForegroundService.stop()
  void refreshBackgroundKeepAlive()
  const subscriptions = [
    AppState.addEventListener('change', () => void refreshBackgroundKeepAlive()),
    relayForegroundService.addListener('onTick', onTick),
    relayForegroundService.addListener('onStopped', giveUpAll)
  ]
  const stopRevival = subscribeConnectionRevival((reason) => {
    if (reason === 'network-change') {
      recover()
    }
  })
  return () => {
    refreshes++
    enabled = false
    stopRevival()
    subscriptions.forEach((subscription) => subscription.remove())
    giveUpAll()
  }
}

function startService(): boolean {
  return (
    relayForegroundService?.start(
      translate('notifications.keepAliveNotice.channel', 'Background connection'),
      translate('notifications.keepAliveNotice.text', 'Staying connected to your computer')
    ) ?? false
  )
}

function giveUp(hostId: string): void {
  const host = hosts.get(hostId)
  if (stopKeeping(hostId)) {
    host?.onGivenUp()
  }
}

function giveUpAll(): void {
  ;[...hosts.keys()].forEach(giveUp)
}

function recover(): void {
  if (connectivityHandoffs.isConnected()) {
    runKeptTimers(RECOVERY_WINDOW_MS)
  }
}

function scheduleTick(): void {
  if (hosts.size === 0) {
    return
  }
  const live = [...hosts.values()].some((host) => host.lostAt === null)
  relayForegroundService?.scheduleTick(live ? CHECK_EVERY_MS : FIRST_RETRY_MS * 2 ** retries)
}

function onTick(): void {
  const now = Date.now()
  for (const [hostId, host] of hosts) {
    if (host.lostAt !== null && now - host.lostAt >= KEPT_HOST_GIVE_UP_MS) {
      giveUp(hostId)
    }
  }
  if (hosts.size === 0) {
    return
  }
  retries++
  scheduleTick()
  if (!connectivityHandoffs.isConnected()) {
    return
  }
  runKeptTimers(CHECK_WINDOW_MS)
  // Every live computer answers the liveness check at once; silence needs more time to reach a verdict.
  setTimeout(() => {
    if ([...hosts.values()].some((host) => isSilentSince(host, now))) {
      runKeptTimers(RECOVERY_WINDOW_MS)
    }
  }, CHECK_VERDICT_MS)
}

function isSilentSince({ client, lostAt }: KeptHost, since: number): boolean {
  const heardAt = client.getLastInboundAt?.() ?? null
  return lostAt === null && heardAt !== null && heardAt < since
}
