import type { DesktopRoute } from '../../../shared/apimes/desktop-remote'
import { recordDesktopLink } from '../../observability/desktop-link-history'
import { startSpan } from '../../observability/tracer'
import type { LanMisses } from './desktop-direct'
import type { TicketTrace } from './desktop-ticket'

export function traceControl(attributes: Record<string, string | number | undefined>) {
  startSpan('desktop.control', { kind: 'client', attributes }).end()
}

/** Tells one link's drops, route changes and recoveries to the history a diagnostic report carries. */
export class DesktopLinkLog {
  private route?: DesktopRoute
  private pathLostAt?: number
  private controlLostAt?: number
  private ticketLostAt?: number
  private lan?: string
  private ended = false
  /** Whether the relay resumes a session, renewal is independent of its tickets, and routes can change. */
  relay: () => { relayResume?: boolean; renewal?: boolean; pathSwitching?: boolean } = () => ({})
  constructor(private readonly side: 'host' | 'device') {}

  connected(route: DesktopRoute, reason?: string) {
    const { side, route: previousRoute, pathLostAt } = this
    this.route = route
    this.pathLostAt = undefined
    if (route === 'direct') {
      this.lan = undefined
    }
    if (!previousRoute) {
      const { pathSwitching } = this.relay()
      recordDesktopLink('connected', { side, route, pathSwitching })
    } else if (pathLostAt !== undefined) {
      const recoveryMs = performance.now() - pathLostAt
      recordDesktopLink('path-restored', { side, route, previousRoute, recoveryMs })
    } else if (route !== previousRoute) {
      recordDesktopLink('route-changed', { side, route, previousRoute, reason })
    }
  }

  pathLost(reason: string, silentMs?: number) {
    this.pathLostAt ??= performance.now()
    recordDesktopLink('path-lost', { side: this.side, route: this.route, reason, silentMs })
  }

  get controlLostMs() {
    const since = this.controlLostAt ?? this.ticketLostAt
    return since === undefined ? undefined : performance.now() - since
  }

  controlLost(reason: string, closeCode?: number, silentMs?: number) {
    this.controlLostAt ??= performance.now()
    if (this.reportable) {
      recordDesktopLink('control-lost', {
        ...this.relay(),
        side: this.side,
        route: this.route,
        reason,
        closeCode,
        silentMs
      })
    }
  }

  controlRestored(reason: string) {
    const recoveryMs = this.controlLostMs
    if (recoveryMs !== undefined && this.reportable) {
      const event = this.controlLostAt === undefined ? 'ticket-restored' : 'control-restored'
      recordDesktopLink(event, {
        side: this.side,
        route: this.route,
        reason,
        recoveryMs
      })
    }
    this.controlLostAt = undefined
    this.ticketLostAt = undefined
  }

  /** A ticket the service did not give. The connections it is for can still be fine. */
  ticketFailed(reason: string, trace: TicketTrace, requestMs: number) {
    this.ticketLostAt ??= performance.now()
    // Without a link, an offline computer already ends each try as connect-failed.
    if (this.reportable && (reason !== 'peer_offline' || this.route)) {
      recordDesktopLink('ticket-failed', {
        ...trace,
        side: this.side,
        route: this.route,
        reason,
        requestMs
      })
    }
  }

  /** The system proxy did not answer and the ticket came without it. */
  ticketDirect(requestMs: number) {
    recordDesktopLink('ticket-direct', { side: this.side, route: this.route, requestMs })
  }

  lanMissed(miss: LanMisses) {
    const { reason, lan, tailscale, otherAddress } = miss
    const key = [reason, lan, tailscale, otherAddress].join()
    if (this.lan !== key) {
      this.lan = key
      recordDesktopLink('lan-missed', { ...miss, side: this.side, route: this.route })
    }
  }

  queueFull(reason: 'request' | 'reply' | 'stream') {
    recordDesktopLink('queue-full', { side: this.side, route: this.route, reason })
  }

  end(reason: string, closeCode?: number) {
    if (this.ended || !this.reportable) {
      return
    }
    this.ended = true
    const event = this.route ? 'session-ended' : 'connect-failed'
    recordDesktopLink(event, {
      ...this.relay(),
      side: this.side,
      route: this.route,
      reason,
      closeCode
    })
  }

  // A host waits for a computer that may be off all day; that is not a drop.
  private get reportable() {
    return this.side === 'device' || this.route !== undefined
  }
}
