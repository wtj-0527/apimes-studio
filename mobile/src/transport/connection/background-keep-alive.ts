import { AppState, Platform } from 'react-native'
import { relayForegroundService } from '../../../modules/apimes-relay-foreground/src'
import { subscribeConnectionRevival } from '../../diagnostics/connection/connection-revival-signal'
import { translate } from '../../i18n/mobile-i18n'
import { loadNotificationDeliveryPreferences } from '../../notifications/delivery-policy/notification-delivery-preferences'
import { getNotificationPermissionState } from '../../notifications/delivery-policy/notification-permissions'
import { applyBackgroundTimerHolds, holdBackgroundTimers } from '../../platform/background-timers'
import { loadPushNotificationsEnabled } from '../../storage/preferences'
import type { PhoneAccount } from '../../account/phone-account'
import { backgroundKeptHosts } from './background-kept-hosts'
import { connectivityHandoffs } from './connectivity-handoff'
import type { StableLogicalRpcClient } from './stable-logical-rpc-client'

// The relay drops a phone silent for 5 minutes. Android promises no limit on how late an inexact alarm comes.
const CHECK_EVERY_MS = 150_000
const FIRST_RETRY_MS = 60_000
// Past this a computer is taken to be off: push still delivers, and the next open reconnects.
const KEPT_HOST_GIVE_UP_MS = 15 * 60_000
const CHECK_WINDOW_MS = 12_000
const CHECK_VERDICT_MS = 10_000
const RECOVERY_WINDOW_MS = 30_000

type KeptClient = Pick<StableLogicalRpcClient, 'getState' | 'getLastInboundAt' | 'onStateChange'>

/** `openedBy`: the sign-in a computer came with; none for one paired by code. */
type KeptComputer = { id: string; openedBy?: string }

type KeptHost = {
  client: KeptClient
  openedBy: string | undefined
  keptAt: number
  lostAt: number | null
  stopWatching: () => void
  onGivenUp: () => void
}

type Account = Pick<PhoneAccount, 'signInKey' | 'subscribe'>

const hosts = new Map<string, KeptHost>()
let account: Account | null = null
let enabled = false
let retries = 0
let refreshes = 0
// One stretch with a service. A tick or an end of an earlier one is not this one's.
// From the clock: a service from before a JS reload must not pass for one from after it.
let round = Date.now()
let tickAt: number | null = null
let verdict: ReturnType<typeof setTimeout> | undefined
let openWindow: { until: number; release: () => void } | null = null

/** Keeps a connected computer's connection past the app leaving the screen; false leaves the usual grace period. */
export function keepInBackground(
  { id, openedBy }: KeptComputer,
  client: KeptClient,
  onGivenUp: () => void
): boolean {
  if (hosts.has(id)) {
    return true
  }
  if (!enabled || isSignedOutOf(openedBy) || client.getState() !== 'connected' || !startService()) {
    return false
  }
  const host: KeptHost = {
    client,
    openedBy,
    keptAt: Date.now(),
    lostAt: null,
    stopWatching: () => {},
    onGivenUp
  }
  hosts.set(id, host)
  backgroundKeptHosts.add(id)
  host.stopWatching = client.onStateChange((state) => {
    if (state === 'connected') {
      host.lostAt = null
    } else if (host.lostAt === null) {
      host.lostAt = Date.now()
      retries = 0
      recover()
    }
    scheduleTick()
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
    endRound()
  }
  return true
}

function endRound(): void {
  round++
  tickAt = null
  clearTimeout(verdict)
  relayForegroundService?.stop()
  openWindow?.release()
  openWindow = null
}

/** Lets JS timers run for a moment while a connection is kept; React Native freezes them in the background. */
export function runKeptTimers(durationMs: number): void {
  const until = Date.now() + durationMs
  if (hosts.size === 0 || (openWindow && openWindow.until >= until)) {
    return
  }
  const before = openWindow
  openWindow = { until, release: holdBackgroundTimers(durationMs) }
  before?.release()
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

export function startBackgroundKeepAlive(phoneAccount: Account): () => void {
  if (Platform.OS !== 'android' || !relayForegroundService) {
    return () => {}
  }
  account = phoneAccount
  // A JS reload can leave the last run's service up.
  relayForegroundService.stop()
  void refreshBackgroundKeepAlive()
  const subscriptions = [
    AppState.addEventListener('change', () => void refreshBackgroundKeepAlive()),
    relayForegroundService.addListener('onTick', onTick),
    relayForegroundService.addListener('onStopped', onStopped)
  ]
  const stopAccount = phoneAccount.subscribe(giveUpSignedOut)
  const stopRevival = subscribeConnectionRevival((reason) => {
    if (reason === 'network-change') {
      recover()
      scheduleTick()
    }
  })
  return () => {
    refreshes++
    enabled = false
    stopRevival()
    stopAccount()
    subscriptions.forEach((subscription) => subscription.remove())
    giveUpAll()
  }
}

function startService(): boolean {
  return (
    relayForegroundService?.start(
      round,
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

/** Removing an account's computers takes a while, as each is told first; keeping them ends at once. */
function giveUpSignedOut(): void {
  for (const [hostId, { openedBy }] of hosts) {
    if (isSignedOutOf(openedBy)) {
      giveUp(hostId)
    }
  }
}

function isSignedOutOf(openedBy: string | undefined): boolean {
  const current = account?.signInKey()
  // Undefined: not known, as while the keychain can't be read.
  return openedBy !== undefined && current !== undefined && current !== openedBy
}

function recover(): void {
  if (connectivityHandoffs.isConnected()) {
    runKeptTimers(RECOVERY_WINDOW_MS)
  }
}

/** When this computer's time to come back is up. Without a network a dead connection may never say so. */
function giveUpAt({ keptAt, lostAt }: KeptHost): number {
  const { offlineSince } = connectivityHandoffs
  const offlineAt = offlineSince === null ? Infinity : Math.max(offlineSince, keptAt)
  return Math.min(lostAt ?? Infinity, offlineAt) + KEPT_HOST_GIVE_UP_MS
}

/** Only ever brings the next tick forward, so one computer coming and going can't put off another's. */
function scheduleTick(): void {
  if (hosts.size === 0) {
    return
  }
  const now = Date.now()
  const kept = [...hosts.values()]
  const live = kept.some((host) => host.lostAt === null)
  const checkMs = live ? CHECK_EVERY_MS : FIRST_RETRY_MS * 2 ** retries
  // Offline there is nothing to check, only the time that runs out.
  const checkAt = connectivityHandoffs.isConnected() ? now + checkMs : Infinity
  const at = Math.min(tickAt ?? Infinity, checkAt, ...kept.map(giveUpAt))
  if (at !== tickAt) {
    tickAt = at
    relayForegroundService?.scheduleTick(round, Math.max(0, at - now))
  }
}

function onStopped(ended: { round: number }): void {
  if (ended.round === round) {
    giveUpAll()
  }
}

function onTick(tick: { round: number }): void {
  if (tick.round === round && hosts.size > 0) {
    check()
  }
  // Also ends the moment Android gave this to start in.
  applyBackgroundTimerHolds()
}

function check(): void {
  const now = Date.now()
  tickAt = null
  for (const [hostId, host] of hosts) {
    if (now >= giveUpAt(host)) {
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
  clearTimeout(verdict)
  verdict = setTimeout(() => {
    if ([...hosts.values()].some((host) => isSilentSince(host, now))) {
      runKeptTimers(RECOVERY_WINDOW_MS)
    }
  }, CHECK_VERDICT_MS)
}

function isSilentSince({ client, lostAt }: KeptHost, since: number): boolean {
  const heardAt = client.getLastInboundAt?.() ?? null
  return lostAt === null && heardAt !== null && heardAt < since
}
