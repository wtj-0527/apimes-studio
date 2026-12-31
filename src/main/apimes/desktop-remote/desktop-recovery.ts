import { bindDesktopPeer } from './desktop-peer-lifetime'
import type { PeerSocket } from '../../../shared/apimes/p2p/peer-socket'
import { DesktopAuthorization, type DesktopAuthority } from './desktop-authorization'
import type WebSocket from 'ws'
import { DesktopRelayLanes } from './desktop-relay-lanes'
import { DesktopLinkLog, traceControl } from './desktop-link-log'
import type { DesktopRoute } from '../../../shared/apimes/desktop-remote'
import { refusals, ticketFailure } from './desktop-lease'
import { DesktopControlState } from './desktop-control-state'
export abstract class DesktopRecovery extends DesktopControlState {
  refreshRelay() {
    this.disconnected('signal_lost')
  }
  protected readyTimeout?: NodeJS.Timeout
  protected renewal?: NodeJS.Timeout
  protected nonce = ''
  private asleep?: number
  suspend(sleep: boolean) {
    if (!sleep || !this.continuity || !this.independent || !this.onPause) {
      return this.close()
    }
    this.asleep ??= Date.now()
    this.onPause()
    this.authorization?.pause()
  }
  wake() {
    if (this.asleep !== undefined) {
      const elapsed = Date.now() - this.asleep
      this.asleep = undefined
      this.authorization?.wake(elapsed)
    }
  }
  get approved() {
    return this.leased ? Promise.resolve(true) : this.authorization?.approved.promise
  }
  get online() {
    if (this.leased) {
      return this.live()
    }
    return this.asleep === undefined && !!this.authorization?.online && this.live()
  }
  dataLane() {
    return this.lanes.replaceData()
  }
  abstract live: () => boolean
  abstract close: () => void
  readonly lifetime = new AbortController()
  readonly signal = this.lifetime.signal
  failure?: 'desktop_account_limit'
  networkFailure = false
  denied = false
  private started = performance.now()
  protected interrupt(reason: string) {
    this.log.controlLost(reason, this.relayCloseCode, this.pulse?.silentMs())
    this.trace(reason)
  }
  protected restored(reason: string) {
    this.trace(reason)
    this.log.controlRestored(reason)
    this.attempts = 0
    clearTimeout(this.retry)
    this.pendingRetry = undefined
  }
  protected retry?: NodeJS.Timeout
  protected attempts = 0
  protected abstract disconnected(reason: string): void
  protected deadline = 0
  protected timer?: NodeJS.Timeout
  protected authorization?: DesktopAuthorization
  private replacement?: DesktopAuthorization
  private retire?: () => void
  replace(sessionId: string, retire: () => void, signal: AbortSignal) {
    const old = this.authorization
    if (signal.aborted || !this.offer || this.replacement || !this.mayOpen()) {
      return Promise.resolve(false)
    }
    if (!old?.online || old.sessionId === sessionId) {
      return Promise.resolve(false)
    }
    const { api, grantId } = this.offer
    const next: DesktopAuthorization = new DesktopAuthorization(
      api,
      grantId,
      sessionId,
      this.side,
      () => this.route,
      (reason) => this.authorization === next && this.refused(reason),
      this.deadline - performance.now()
    )
    this.replacement = next
    this.retire = retire
    const cancel = () => next.close()
    signal.addEventListener('abort', cancel, { once: true })
    next.start()
    return next.approved.promise.then((ok) => {
      signal.removeEventListener('abort', cancel)
      this.replacement = undefined
      this.retire = undefined
      if (!ok || signal.aborted || !next.online || this.signal.aborted) {
        next.close()
        if (!this.authorization) {
          this.end('revoked')
        }
        return false
      }
      const replacing = this.authorization === old
      next.onHold = () => this.onPause?.()
      next.onOnline = () => this.onOnline?.()
      this.authorization = next
      old.close()
      if (replacing) {
        retire()
      }
      return true
    })
  }
  private refused(reason: string) {
    if (
      reason === 'rollback' &&
      !this.replacement &&
      this.paired &&
      performance.now() < this.deadline
    ) {
      this.negotiate()
      this.trace('lease_only')
      return
    }
    if (reason === 'revoked' && this.replacement) {
      this.retire?.()
      this.authorization = undefined
      this.pendingUntil = this.deadline
      return
    }
    this.end(reason)
  }
  private pendingUntil = 0
  private offer?: { api: DesktopAuthority; grantId: string; sessionId: string }
  leaseOnly() {
    this.negotiate()
    this.leased = true
    this.continuity = true
  }
  negotiate(api?: DesktopAuthority, grantId?: string, sessionId?: string) {
    this.leased = false
    this.replacement?.close()
    this.authorization?.close()
    this.authorization = undefined
    this.pendingUntil = 0
    this.offer = api && grantId && sessionId ? { api, grantId, sessionId } : undefined
  }
  get independent() {
    return this.authorization?.confirmed === true
  }
  get authorized() {
    return this.independent
      ? !!(this.authorization?.live || this.authorization?.holding)
      : performance.now() < (this.pendingUntil || this.deadline)
  }
  mayOpen = () =>
    this.live() && performance.now() < this.deadline && (!this.independent || this.online)
  protected arm(deadline: number) {
    this.deadline = deadline
    clearTimeout(this.timer)
    this.timer = setTimeout(
      () => {
        if (
          this.independent &&
          this.live() &&
          this.resumable &&
          (this.route !== 'relay' || this.continuity)
        ) {
          if (this.ws) {
            this.disconnected('relay_ticket_elapsed')
          }
        } else {
          this.end('expired')
        }
      },
      Math.ceil(deadline - performance.now())
    )
  }
  connected(route: DesktopRoute, reason?: string) {
    this.log.connected(route, reason)
    this.route = route
    if (this.offer && !this.authorization) {
      const { api, grantId, sessionId } = this.offer
      this.pendingUntil = this.deadline
      this.authorization = new DesktopAuthorization(
        api,
        grantId,
        sessionId,
        this.side,
        () => this.route,
        (reason) => this.refused(reason),
        this.deadline - performance.now()
      )
      this.authorization.onOnline = () => this.onOnline?.()
      this.authorization.onHold = this.continuity ? () => this.onPause?.() : undefined
      this.authorization.start()
    }
    this.trace('connected')
    this.started = performance.now()
  }
  bindPeer(peer: PeerSocket) {
    bindDesktopPeer(peer, this.signal, this.live)
  }
  stage = 'lease'
  constructor(
    readonly side: 'host' | 'device',
    readonly log = new DesktopLinkLog(side)
  ) {
    super()
    log.relay = () => ({
      relayResume: this.correlated,
      renewal: this.independent,
      pathSwitching: this.continuity
    })
  }
  protected ws?: WebSocket
  protected authenticated = false
  get paired() {
    return this.authenticated
  }
  protected lanes = new DesktopRelayLanes(
    () =>
      this.authenticated && performance.now() < this.deadline && this.live() ? this.ws : undefined,
    () => this.disconnected('relay_queue_closed')
  )
  congested = () => this.lanes.congested()
  full = () => !!this.authorization?.holding || this.lanes.full()
  probeBusy = () => this.lanes.probeBusy()
  protected relayStage = 'idle'
  protected relayCloseCode?: number
  stopWith(reason: string) {
    if (!this.signal.aborted) {
      this.log.end(reason, this.dataCloseCode ?? this.relayCloseCode)
      this.trace(reason)
      this.close()
    }
  }
  protected trace(reason: string) {
    traceControl({
      reason,
      stage: this.stage,
      side: this.side,
      dataCloseCode: this.dataCloseCode,
      relayCloseCode: this.relayCloseCode,
      relayStage: this.relayStage,
      relayBufferedBytes: this.ws?.bufferedAmount ?? 0,
      queuedBytes: this.lanes.queuedBytes(),
      dataBufferedBytes: this.dataBuffered(),
      route: this.route ?? 'connecting',
      durationMs: Math.round(performance.now() - this.started),
      recoveryMs: Math.round(this.log.controlLostMs ?? 0),
      attempt: this.attempts
    })
  }
  protected end(reason: string) {
    this.denied = true
    this.stopWith(reason)
  }
  protected failed(error: unknown, retry: () => void) {
    if (this.signal.aborted) {
      return
    }
    const reason = error instanceof Error ? error.message : ''
    if (refusals.has(reason) && !(this.independent && reason === 'expired')) {
      if (reason === 'desktop_account_limit') {
        this.failure = reason
      }
      return this.end(reason)
    }
    // The relay connection is still up, or its loss is already on record.
    this.trace(ticketFailure(error))
    this.schedule(retry)
  }
  protected pendingRetry?: () => void
  retryNow() {
    this.onNetwork?.()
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
    const jitter = this.continuity ? 0.8 + 0.2 * Math.random() : 1
    const wait = Math.min(4000, 250 * 2 ** this.attempts++) * jitter
    this.retry = setTimeout(this.pendingRetry, wait)
  }
}
