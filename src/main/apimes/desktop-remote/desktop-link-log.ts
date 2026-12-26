import type { DesktopRoute } from '../../../shared/apimes/desktop-remote'
import { recordDesktopLink } from '../../observability/desktop-link-history'
import { startSpan } from '../../observability/tracer'

export function traceControl(attributes: Record<string, string | number | undefined>) {
  startSpan('desktop.control', { kind: 'client', attributes }).end()
}

/** Tells one link's drops, route changes and recoveries to the history a diagnostic report carries. */
export class DesktopLinkLog {
  private route?: DesktopRoute
  private pathLostAt?: number
  private controlLostAt?: number
  private ended = false
  constructor(private readonly side: 'host' | 'device') {}

  connected(route: DesktopRoute, reason?: string) {
    const { side, route: previousRoute, pathLostAt } = this
    this.route = route
    this.pathLostAt = undefined
    if (!previousRoute) {
      recordDesktopLink('connected', { side, route })
    } else if (pathLostAt !== undefined) {
      const recoveryMs = performance.now() - pathLostAt
      recordDesktopLink('path-restored', { side, route, previousRoute, recoveryMs })
    } else if (route !== previousRoute) {
      recordDesktopLink('route-changed', { side, route, previousRoute, reason })
    }
  }

  pathLost(reason: string) {
    this.pathLostAt ??= performance.now()
    recordDesktopLink('path-lost', { side: this.side, route: this.route, reason })
  }

  get controlLostMs() {
    return this.controlLostAt === undefined ? undefined : performance.now() - this.controlLostAt
  }

  controlLost(reason: string, closeCode?: number) {
    this.controlLostAt ??= performance.now()
    if (this.reportable) {
      recordDesktopLink('control-lost', { side: this.side, route: this.route, reason, closeCode })
    }
  }

  controlRestored(reason: string) {
    const recoveryMs = this.controlLostMs
    if (recoveryMs !== undefined && this.reportable) {
      recordDesktopLink('control-restored', {
        side: this.side,
        route: this.route,
        reason,
        recoveryMs
      })
    }
    this.controlLostAt = undefined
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
    recordDesktopLink(event, { side: this.side, route: this.route, reason, closeCode })
  }

  // A host waits for a computer that may be off all day; that is not a drop.
  private get reportable() {
    return this.side === 'device' || this.route !== undefined
  }
}
