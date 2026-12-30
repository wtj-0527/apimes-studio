import { peekHosts } from '../../host-catalog/host-store'
import type { ConnectionLogSink } from '../../diagnostics/connection/connection-log-types'
import type { HostProfile } from '../../host-catalog/host-profile'
import { upgradePeer } from '../../diagnostics/p2p/PeerSessions'
import { directPathForEndpoint } from '../relay/mobile-direct-endpoint-probe'
import { isKeptInBackground } from './background-kept-hosts'
import type { StableLogicalRpcClient } from './stable-logical-rpc-client'
import {
  openHostDirect,
  startMobileEndpointLifecycle,
  type EndpointLifecycle
} from './mobile-endpoint-lifecycle'
import { skipsDirectEndpoint, createUndialableDirectClient } from './undialable-direct-endpoint'
import { loadRoutes, onRoutesChanged, routeSettings } from './route-settings'
import { routePlan } from './peer-route-policy'

export function startHostRoutes(
  client: StableLogicalRpcClient,
  initialHost: HostProfile,
  log: ConnectionLogSink
): EndpointLifecycle {
  let host = initialHost
  let owner: ReturnType<typeof startMobileEndpointLifecycle> | undefined
  let peer: AbortController | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  let foreground = true
  let held = true
  let changing = false
  let retry = 0
  const connected = () => {
    if (client.getState() !== 'connected') {
      return null
    }
    const current = client.getActivePath()
    return current === 'relay' || current === 'p2p' ? current : 'direct'
  }
  function cancelPending() {
    clearTimeout(timer)
    if (connected() !== 'p2p') {
      peer?.abort()
      peer = undefined
    }
  }
  // A second connection just to change routes isn't worth the battery while no one is looking.
  const mayUpgrade = () => foreground && !isKeptInBackground(initialHost.id)
  function schedule() {
    clearTimeout(timer)
    const prefs = routeSettings()
    if (stopped || !prefs || !mayUpgrade() || changing) {
      return
    }
    const active = connected()
    const plan = routePlan(prefs, active)
    if (plan.negotiatePeer && !peer) {
      timer = setTimeout(negotiate, Math.min(120000, 2000 * 2 ** retry))
    }
  }
  function negotiate() {
    const prefs = routeSettings()
    if (
      !prefs ||
      stopped ||
      !mayUpgrade() ||
      peer ||
      !routePlan(prefs, connected()).negotiatePeer
    ) {
      return
    }
    const attempt = new AbortController()
    peer = attempt
    void upgradePeer(client, host, attempt.signal, log).then(
      () => {
        retry = 0
      },
      () => {
        if (peer === attempt) {
          peer = undefined
          retry++
          schedule()
        }
      }
    )
  }
  function configure() {
    const prefs = routeSettings()
    if (!prefs || stopped || changing) {
      return
    }
    changing = true
    // A successful write invalidates the catalog cache before the next list load.
    const saved = peekHosts()?.find((row) => row.id === host.id) ?? owner?.savedDirectEndpoint()
    if (saved) {
      host = { ...host, endpoint: saved.endpoint, directEndpointOrigin: saved.directEndpointOrigin }
    }
    owner?.stop()
    owner = undefined
    cancelPending()
    const plan = routePlan(prefs, connected())
    if (plan.active !== 'p2p') {
      peer?.abort()
      peer = undefined
      if (!plan.active) {
        const path = directPathForEndpoint(host.endpoint)
        client.suspendActiveSession()
        if (prefs.direct && !skipsDirectEndpoint(host)) {
          client.resumeDial(openHostDirect(host, host.endpoint, log), path)
        } else if (prefs.relay && host.relay) {
          client.resumeDial(createUndialableDirectClient(), path)
        }
      }
    }
    if (prefs.direct || (prefs.relay && host.relay)) {
      owner = startMobileEndpointLifecycle(client, host, log, prefs)
      owner.setForeground(foreground)
      owner.setHeld?.(held)
    }
    changing = false
    schedule()
  }
  client.suspendActiveSession()
  const unsubscribe = onRoutesChanged(configure)
  const off = client.onStateChange((state) => {
    if (stopped || changing) {
      return
    }
    if (client.getActivePath() === 'p2p' && state !== 'connected') {
      if (state !== 'auth-failed') {
        configure()
      }
      return
    }
    if (connected() === 'p2p') {
      // The authenticated session now owns the socket until physical close.
      peer = undefined
    }
    if (state !== 'connected' || connected() === 'direct') {
      cancelPending()
    }
    schedule()
  })
  void loadRoutes()
  if (routeSettings()) {
    configure()
  }
  return {
    setForeground(active, fromBackground) {
      foreground = active
      if (!active) {
        cancelPending()
      }
      owner?.setForeground(active, fromBackground)
      schedule()
    },
    demand() {
      owner?.demand?.()
    },
    setHeld(next) {
      held = next
      owner?.setHeld?.(next)
    },
    nudge(reason) {
      owner?.nudge(reason)
      schedule()
    },
    stop() {
      stopped = true
      unsubscribe()
      off()
      cancelPending()
      peer?.abort()
      owner?.stop()
    }
  }
}
