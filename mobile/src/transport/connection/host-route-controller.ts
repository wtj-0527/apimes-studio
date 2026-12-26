import type { ConnectionLogSink } from '../../diagnostics/connection/connection-log-types'
import type { HostProfile } from '../../host-catalog/host-profile'
import { upgradePeer } from '../../diagnostics/p2p/PeerSessions'
import { directPathForEndpoint } from '../relay/mobile-direct-endpoint-probe'
import type { StableLogicalRpcClient } from './stable-logical-rpc-client'
import { openHostDirect, startMobileEndpointLifecycle } from './mobile-endpoint-lifecycle'
import { skipsDirectEndpoint, createUndialableDirectClient } from './undialable-direct-endpoint'
import { loadRoutes, onRoutesChanged, routeSettings } from './route-settings'
import { routePlan } from './peer-route-policy'

type Lifecycle = ReturnType<typeof startMobileEndpointLifecycle>

export function startHostRoutes(
  client: StableLogicalRpcClient,
  host: HostProfile,
  log: ConnectionLogSink
): Lifecycle {
  let owner: Lifecycle | undefined
  let peer: AbortController | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  let foreground = true
  let held = true
  let changing = false
  let retry = 0
  const path = directPathForEndpoint(host.endpoint)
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
  function schedule() {
    clearTimeout(timer)
    const prefs = routeSettings()
    if (stopped || !prefs || !foreground || changing) {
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
    if (!prefs || stopped || !foreground || peer || !routePlan(prefs, connected()).negotiatePeer) {
      return
    }
    const attempt = new AbortController()
    peer = attempt
    void upgradePeer(client, host, attempt.signal).then(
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
    owner?.stop()
    owner = undefined
    cancelPending()
    const plan = routePlan(prefs, connected())
    if (plan.active !== 'p2p') {
      peer?.abort()
      peer = undefined
      if (!plan.active) {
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
