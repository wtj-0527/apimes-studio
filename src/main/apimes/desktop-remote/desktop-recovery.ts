import type WebSocket from 'ws'
import { DesktopRelayLanes } from './desktop-relay-lanes'
import { startSpan } from '../../observability/tracer'
import type { DesktopRoute } from '../../../shared/apimes/desktop-remote'
import { refusals } from './desktop-lease'
export abstract class DesktopRecovery {
  abstract live: () => boolean
  abstract close: () => void
  readonly lifetime = new AbortController()
  readonly signal = this.lifetime.signal
  failure?: 'desktop_account_limit'
  networkFailure = false
  denied = false
  route?: DesktopRoute
  resumable = false
  private started = performance.now()
  private interrupted?: number
  protected interrupt(reason: string) {
    this.interrupted ??= performance.now()
    this.trace(reason)
  }
  protected restored(reason: string) {
    this.trace(reason)
    this.interrupted = undefined
    this.attempts = 0
  }
  protected retry?: NodeJS.Timeout
  protected attempts = 0
  connected(route: DesktopRoute) {
    this.route = route
    this.trace('connected')
    this.started = performance.now()
  }
  stage = 'lease'
  constructor(private side: 'host' | 'device') {}
  protected ws?: WebSocket
  protected authenticated = false
  protected lanes = new DesktopRelayLanes(
    () => (this.authenticated && this.live() ? this.ws : undefined),
    () => this.close()
  )
  congested = () => this.lanes.congested()
  probeBusy = () => this.lanes.probeBusy()
  protected relayStage = 'idle'
  protected relayCloseCode?: number
  dataCloseCode?: number
  directResult?: (success: boolean) => void
  dataBuffered = () => 0
  private diagnostics() {
    return {
      side: this.side,
      ...(this.dataCloseCode === undefined ? {} : { dataCloseCode: this.dataCloseCode }),
      relayStage: this.relayStage,
      relayBufferedBytes: this.ws?.bufferedAmount ?? 0,
      queuedBytes: this.lanes.queuedBytes(),
      dataBufferedBytes: this.dataBuffered(),
      ...(this.relayCloseCode === undefined ? {} : { relayCloseCode: this.relayCloseCode })
    }
  }
  stopWith(reason: string) {
    if (!this.signal.aborted) {
      this.trace(reason)
      this.close()
    }
  }
  protected trace(reason: string) {
    startSpan('desktop.control', {
      kind: 'client',
      attributes: {
        reason,
        stage: this.stage,
        ...this.diagnostics(),
        route: this.route ?? 'connecting',
        durationMs: Math.round(performance.now() - this.started),
        recoveryMs:
          this.interrupted === undefined ? 0 : Math.round(performance.now() - this.interrupted),
        attempt: this.attempts
      }
    }).end()
  }
  protected end(reason: string) {
    this.denied = true
    if (!this.signal.aborted) {
      this.trace(reason)
    }
    this.close()
  }
  protected failed(error: unknown, retry: () => void) {
    if (this.signal.aborted) {
      return
    }
    const reason = error instanceof Error ? error.message : ''
    if (refusals.has(reason)) {
      if (reason === 'desktop_account_limit') {
        this.failure = reason
      }
      return this.end(reason)
    }
    this.interrupt(
      reason === 'peer_offline' || reason === 'lease_timeout' ? reason : 'lease_failed'
    )
    this.schedule(retry)
  }
  protected pendingRetry?: () => void
  retryNow() {
    if (this.pendingRetry) {
      clearTimeout(this.retry)
      this.pendingRetry()
    }
  }
  protected schedule(run: () => void) {
    if (!this.live()) {
      return this.end('expired')
    }
    this.pendingRetry = () => {
      this.pendingRetry = undefined
      if (this.live()) {
        run()
      } else {
        this.end('expired')
      }
    }
    this.retry = setTimeout(this.pendingRetry, Math.min(4000, 250 * 2 ** this.attempts++))
  }
}
