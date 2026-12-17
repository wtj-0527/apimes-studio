import type { ConnectionLogSink } from '../../diagnostics/connection/connection-log-types'
import type { HostProfile } from '../../host-catalog/host-profile'
import { upgradePeer } from '../../diagnostics/p2p/PeerSessions'
import { directPathForEndpoint } from '../relay/mobile-direct-endpoint-probe'
import type { RpcClient } from '../rpc/rpc-client-contract'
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
  let candidate: RpcClient | undefined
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
    candidate?.close()
    candidate = undefined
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
    const plan = routePlan(prefs, active, prefs.consent)
    if (active === 'p2p') {
      owner?.stop()
      owner = undefined
      if (plan.probeDirect && !candidate && !skipsDirectEndpoint(host)) {
        timer = setTimeout(probe, 30000)
      }
    } else if (plan.negotiatePeer && !peer) {
      timer = setTimeout(negotiate, Math.min(120000, 2000 * 2 ** retry))
    }
  }
  function probe() {
    if (stopped || !foreground || connected() !== 'p2p' || !routeSettings()?.direct) {
      return
    }
    const next = openHostDirect(host, host.endpoint, log)
    candidate = next
    void client
      .migrateTo(next, path, 10000, () => candidate !== next || connected() !== 'p2p')
      .then(
        () => {
          candidate = undefined
          configure()
        },
        () => {
          if (candidate === next) {
            candidate = undefined
            schedule()
          }
        }
      )
  }
  function negotiate() {
    const prefs = routeSettings()
    if (
      !prefs ||
      stopped ||
      !foreground ||
      peer ||
      !routePlan(prefs, connected(), prefs.consent).negotiatePeer
    ) {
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
    const plan = routePlan(prefs, connected(), prefs.consent)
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
      if (prefs.relay && (prefs.direct || host.relay)) {
        owner = startMobileEndpointLifecycle(client, host, log, prefs.direct)
        owner.setForeground(foreground)
        owner.setHeld?.(held)
      }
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
    if (connected() === 'direct') {
      candidate = undefined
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
