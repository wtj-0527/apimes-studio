import { removeHostDownloads } from '../../platform/downloads/host-removal'
import { isApimesForkActive } from '../../../../src/shared/branding/apimes-fork-mode'
import { keepInBackground, stopKeeping } from './background-keep-alive'
import { startHostRoutes } from './host-route-controller'
import { AppState, Platform } from 'react-native'
import { setKeptBotsRevoked } from '../../bots/hosts/kept-server-bot-listings'
import { processDeviceStore } from '../../device-store/device-store'
import { connect } from '../rpc/direct-rpc-connect'
import type { RpcClient } from '../rpc/rpc-client-contract'
import { createStableLogicalRpcClient } from './stable-logical-rpc-client'
import type { ConnectionLogSink } from '../../diagnostics/connection/connection-log-types'
import type { HostProfile } from '../../host-catalog/host-profile'
import { directPathForEndpoint } from '../relay/mobile-direct-endpoint-probe'
import { startMobileEndpointLifecycle } from './mobile-endpoint-lifecycle'
import { keepPassShown, showPassOf } from '../../account/computers/phone-pass'
import { watchHostRevocation } from './host-revocation-watch'
import { onPhoneVerdict } from './phone-removed-notice'
import {
  setHostPairingRefused,
  setHostReachesOffLan,
  setHostUsesRelay
} from '../../host-descriptors/direct-pairing-installations'
import { clearPersistedHostInstallation } from '../../host-descriptors/host-descriptor-persistence'
import { isTailscaleEndpoint } from '../../../../src/shared/remote-runtime/remote-runtime-tailscale-hint'
import { createUndialableDirectClient, skipsDirectEndpoint } from './undialable-direct-endpoint'
import { readvertiseOnPageChange } from './mobile-runtime-capability-negotiation'
import { watchHostDeviceKeyMigration } from '../../pairing/mobile-host-device-key-migration'
import { prepareMobileDeviceKeyAuthSession } from '../encryption/mobile-device-key-auth-session'

const parkers = new WeakMap<RpcClient, () => void>()
export function parkForDownload(client: RpcClient) {
  parkers.get(client)?.()
}

export function openHostLogicalClient(
  host: HostProfile,
  onLog: ConnectionLogSink,
  options?: { previouslyConnected?: boolean }
): RpcClient {
  // Keep app-visible RPC/subscription identity stable while replacing physical sockets.
  // Web runs no relay supervisor, so it must keep dialing whatever endpoint it has.
  const managed = Platform.OS !== 'web' && isApimesForkActive()
  const logical = createStableLogicalRpcClient(
    managed || (Platform.OS !== 'web' && skipsDirectEndpoint(host))
      ? createUndialableDirectClient()
      : connect(host.endpoint, host.deviceToken, host.publicKeyB64, {
          onLog,
          hostId: host.id,
          showPass: showPassOf(host),
          previouslyConnected: options?.previouslyConnected,
          prepareDeviceKeyAuth:
            Platform.OS === 'web'
              ? undefined
              : (allowDeviceKey) =>
                  prepareMobileDeviceKeyAuthSession({
                    hostId: host.id,
                    allowDeviceKey,
                    deviceToken: host.deviceToken
                  })
        }),
    directPathForEndpoint(host.endpoint)
  )
  if (Platform.OS === 'web') {
    return logical
  }

  setHostReachesOffLan(host.id, host.relay !== undefined || isTailscaleEndpoint(host.endpoint))
  setHostUsesRelay(host.id, host.relay !== undefined)
  const start = () =>
    managed
      ? startHostRoutes(logical, host, onLog)
      : startMobileEndpointLifecycle(logical, host, onLog)
  let endpointLifecycle = start()
  let parked = false
  parkers.set(logical, () => {
    if (parked || AppState.currentState === 'active') {
      return
    }
    parked = true
    stopKeeping(host.id)
    endpointLifecycle.stop()
    logical.suspendActiveSession()
  })
  let wasBackgrounded = AppState.currentState === 'background'
  endpointLifecycle.setForeground(AppState.currentState === 'active', false)
  const appStateSubscription = AppState.addEventListener('change', (state) => {
    if (state === 'background') {
      wasBackgrounded = true
    }
    const active = state === 'active'
    const fromBackground = active && wasBackgrounded
    if (active && parked) {
      parked = false
      endpointLifecycle = start()
    }
    if (parked) {
      return
    }
    if (active) {
      wasBackgrounded = false
    }
    if (
      state === 'background' &&
      keepInBackground(host.id, logical, () => endpointLifecycle.setForeground(false))
    ) {
      return
    }
    if (active && stopKeeping(host.id)) {
      // It never left the foreground, and the return check only runs for one that did.
      endpointLifecycle.setForeground(false)
    }
    endpointLifecycle.setForeground(active, fromBackground)
  })
  // A definite revocation: cached screens go at once and stay gone until the desktop accepts this
  // phone again; drafts stay until the host is removed.
  const stopPass = keepPassShown(host, logical)
  const stopPageCapabilities = readvertiseOnPageChange(host.id, logical)
  const stopDeviceKeyMigration = watchHostDeviceKeyMigration(host.id, logical)
  const stopRevocationWipe = watchHostRevocation(logical, (revoked) => {
    const store = processDeviceStore()
    store.fenceHostCache(host.id, revoked)
    setKeptBotsRevoked(host.id, revoked)
    setHostPairingRefused(host.id, revoked)
    if (revoked) {
      removeHostDownloads(host.id, { keepSaved: true })
      void clearPersistedHostInstallation(host.id)
      void store.wipeHost(host.id, ['cache']).catch(() => undefined)
    }
  })
  const stopRemovedNotice = onPhoneVerdict(host.id, (verdict) => {
    // A spare dial's refusal says nothing against a session the computer has taken.
    if (verdict === 'removed' || logical.getState() !== 'connected') {
      logical.setPairingRejected(true)
    }
  })
  const closeLogical = logical.close
  logical.close = () => {
    parkers.delete(logical)
    stopKeeping(host.id)
    stopRemovedNotice()
    stopRevocationWipe()
    stopDeviceKeyMigration()
    stopPageCapabilities()
    stopPass()
    appStateSubscription.remove()
    endpointLifecycle.stop()
    closeLogical()
  }
  logical.setHeld = (held) => endpointLifecycle.setHeld?.(held)
  logical.notifyDemand = () => endpointLifecycle.demand?.()
  const notifyLogicalForeground = logical.notifyForeground
  logical.notifyForeground = (reason = 'focus') => {
    // Foreground nudges probe/replace; re-entering setForeground would suspend healthy relays.
    endpointLifecycle.nudge(reason)
    notifyLogicalForeground(reason)
  }
  return logical
}
