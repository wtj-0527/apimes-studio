import { desktopFeature } from '#shared/apimes/link-path/desktop-link-features'
import { randomUUID } from 'node:crypto'
import { waitForPromiseWithSignal } from '../../../shared/concurrency/abort-signal-reason'
import type { DesktopRoute } from '../../../shared/apimes/desktop-remote'
export { newDesktopSessionId, sessionOffer } from './desktop-session-id'
import { AuthorizationUnavailable, type DesktopAuthority } from './desktop-authorization-response'
export type { DesktopAuthority }
export class DesktopAuthorization {
  private readonly lifetime = new AbortController()
  private renewal?: NodeJS.Timeout
  private watch?: NodeJS.Timeout
  private expiry?: NodeJS.Timeout
  private onlineUntil = 0
  private offlineUntil = 0
  private unavailable = false
  private attempt = 0
  private watchAttempt = 0
  private uncertain = false
  private barrier = 0
  private blocked = false
  private readonly started = performance.now()
  constructor(
    private api: DesktopAuthority,
    private grantId: string,
    readonly sessionId: string,
    private side: 'host' | 'device',
    private route: () => DesktopRoute | undefined,
    private stop: (reason: string) => void,
    private initialRemaining = 30000
  ) {}

  readonly approved = Promise.withResolvers<boolean>()
  private generation = 0
  private sleeping = false
  private remaining = 0
  private sleepingLimit = 0
  private requests = new AbortController()
  private holdUntil = 0
  private renewBy = Infinity
  onHold?: () => void
  onOnline?: () => void
  // Also blocks new relay sends, so nothing leaves before the pause itself has run.
  get holding() {
    const held = this.sleeping || performance.now() < this.holdUntil || this.holdDue
    return held && !this.lifetime.signal.aborted
  }
  pause() {
    if (this.sleeping) {
      return
    }
    this.generation++
    this.requests.abort()
    this.sleeping = true
    this.verifying = true
    this.remaining = this.onlineUntil - performance.now()
    this.sleepingLimit = this.offlineUntil - performance.now()
    clearTimeout(this.renewal)
    clearTimeout(this.watch)
    clearTimeout(this.expiry)
  }
  wake(elapsed: number) {
    if (!this.sleeping || this.lifetime.signal.aborted) {
      return
    }
    this.sleeping = false
    this.requests = new AbortController()
    if (elapsed < 0 || elapsed >= 90000 || this.sleepingLimit <= elapsed) {
      return this.deny('authorization_expired')
    }
    this.onlineUntil = performance.now() + this.remaining - elapsed
    this.offlineUntil = performance.now() + this.sleepingLimit - elapsed
    this.holdUntil = Math.min(this.offlineUntil, performance.now() + 90000 - elapsed)
    this.unavailable = false
    this.arm()
    void this.call('renew')
    void this.call('watch')
  }
  start() {
    this.expiry = setTimeout(
      () => this.deny('authorization_expired'),
      Math.min(30000, this.initialRemaining)
    )
    void this.call('renew')
  }
  close() {
    this.approved.resolve(false)
    this.lifetime.abort()
    clearTimeout(this.renewal)
    clearTimeout(this.watch)
    clearTimeout(this.expiry)
  }
  get confirmed() {
    return this.onlineUntil > 0
  }
  private verifying = false
  get online() {
    if (this.uncertain || this.verifying || this.sleeping) {
      return false
    }
    return !this.lifetime.signal.aborted && performance.now() < this.onlineUntil
  }
  private get deadline() {
    const route = this.route()
    return desktopFeature('grace') && this.unavailable && (route === 'direct' || route === 'peer')
      ? this.offlineUntil
      : this.onlineUntil
  }
  get live() {
    return (
      !this.sleeping &&
      !this.verifying &&
      !this.lifetime.signal.aborted &&
      performance.now() < this.deadline
    )
  }
  private deny(reason: string) {
    if (!this.lifetime.signal.aborted) {
      this.close()
      this.stop(reason)
    }
  }
  // Reads the clock, because a waiting event can run before the expiry timer. Reads happen in the
  // middle of a send, so this must not pause anything itself.
  private get holdDue() {
    const now = performance.now()
    return (
      !this.holdUntil &&
      !!this.onHold &&
      this.confirmed &&
      (this.unavailable || (!this.uncertain && this.renewBy <= now)) &&
      this.route() === 'relay' &&
      this.onlineUntil <= now &&
      this.offlineUntil > now
    )
  }
  // Every event that can carry data or a decision calls this first.
  settle() {
    if (!this.lifetime.signal.aborted && !this.sleeping && this.holdDue) {
      this.verifying = true
      this.holdUntil = Math.min(this.offlineUntil, performance.now() + 90000)
      this.onHold?.()
    }
  }
  private arm = () => {
    clearTimeout(this.expiry)
    this.settle()
    const remaining = (this.holdUntil || this.deadline) - performance.now()
    if (remaining <= 0) {
      return this.deny('authorization_expired')
    }
    this.expiry = setTimeout(this.arm, Math.ceil(remaining))
  }
  private schedule(action: 'renew' | 'watch', ms: number) {
    if (!this.lifetime.signal.aborted) {
      const timer = setTimeout(() => void this.call(action), ms)
      if (action === 'watch') {
        this.watch = timer
      } else {
        this.renewal = timer
      }
    }
  }
  private async call(action: 'renew' | 'watch') {
    const generation = this.generation
    const barrier = this.barrier
    if (!this.api.enabled()) {
      return this.deny(this.online && this.api.disabled?.() ? 'rollback' : 'authorization_disabled')
    }
    const started = performance.now()
    const operationId = randomUUID()
    const timeout = new AbortController()
    const limit = action === 'renew' ? 4000 : 15000
    const timer = setTimeout(() => timeout.abort(new AuthorizationUnavailable()), limit)
    if (action === 'renew') {
      this.renewBy = Math.min(this.renewBy, started + limit)
    }
    const signal = AbortSignal.any([this.lifetime.signal, this.requests.signal, timeout.signal])
    const body = { grantId: this.grantId, revision: 1, sessionId: this.sessionId }
    try {
      const value = await waitForPromiseWithSignal(
        this.api.request(action, body, operationId, signal),
        signal
      )
      if (this.lifetime.signal.aborted || generation !== this.generation) {
        return
      }
      this.settle()
      if (
        !value ||
        typeof value !== 'object' ||
        !('serverNow' in value) ||
        !Number.isSafeInteger(value.serverNow)
      ) {
        return this.deny('invalid_authorization')
      }
      if (!this.api.enabled()) {
        return this.deny(
          this.online && this.api.disabled?.() ? 'rollback' : 'authorization_disabled'
        )
      }
      if (action === 'watch') {
        this.watchAttempt = 0
        this.blocked = false
        if (!('changed' in value) || value.changed !== false) {
          return this.deny('authorization_changed')
        }
        return this.schedule(action, Math.max(0, 250 - (performance.now() - started)))
      }
      if ('pending' in value && value.pending === true) {
        if (this.confirmed) {
          if (!this.uncertain) {
            this.unavailable = true
          }
          this.arm()
          return this.schedule(action, Math.min(5000, 1000 * 2 ** this.attempt++))
        }
        return this.schedule(action, 1000)
      }
      this.accept(value, operationId, started, barrier)
    } catch (error) {
      if (this.lifetime.signal.aborted || generation !== this.generation) {
        return
      }
      if (!(error instanceof AuthorizationUnavailable)) {
        return this.deny(
          error instanceof Error && error.message === 'revoked' ? 'revoked' : 'authorization_denied'
        )
      }
      if (error.uncertain) {
        this.uncertain = true
        this.barrier++
        if (action === 'watch' && !this.blocked) {
          this.blocked = true
          this.api.blockedWatch?.()
        }
      } else if (action === 'renew' && this.confirmed && !this.uncertain && !error.unreadable) {
        this.unavailable = true
        this.arm()
      }
      const attempt = action === 'renew' ? this.attempt++ : this.watchAttempt++
      const delay = Math.min(action === 'watch' ? 24000 : 4000, 250 * 2 ** attempt)
      this.schedule(
        action,
        Math.min(
          2147483647,
          Math.max(error.retryMs, delay) + Math.ceil((Math.random() * delay) / 4)
        )
      )
    } finally {
      clearTimeout(timer)
    }
  }
  private accept(value: object, operationId: string, started: number, barrier: number) {
    const data: Record<string, unknown> = { ...value }
    const { expiresAt, planExpiresAt, serverNow, offlineUntil = expiresAt } = data
    if (
      data.grantId !== this.grantId ||
      data.revision !== 1 ||
      data.sessionId !== this.sessionId ||
      data.operationId !== operationId ||
      data.side !== this.side ||
      typeof expiresAt !== 'number' ||
      typeof planExpiresAt !== 'number' ||
      typeof serverNow !== 'number' ||
      typeof offlineUntil !== 'number' ||
      ![expiresAt, planExpiresAt, offlineUntil].every(Number.isSafeInteger) ||
      (this.confirmed
        ? !this.live && !this.holding
        : performance.now() - this.started >= this.initialRemaining)
    ) {
      return this.deny('invalid_authorization')
    }
    if (barrier !== this.barrier) {
      return this.schedule('renew', 0)
    }
    const offline = !this.online
    this.uncertain = false
    const first = !this.confirmed
    this.onlineUntil = started + Math.min(30000, expiresAt - serverNow, planExpiresAt - serverNow)
    this.offlineUntil = Math.max(
      this.onlineUntil,
      started + Math.min(300000, offlineUntil - serverNow, planExpiresAt - serverNow)
    )
    this.unavailable = false
    this.verifying = false
    this.holdUntil = 0
    this.renewBy = Infinity
    this.attempt = 0
    this.arm()
    if (first && this.online) {
      this.approved.resolve(true)
      void this.call('watch')
    }
    if (offline && this.online) {
      this.onOnline?.()
    }
    const next = started + (this.side === 'host' ? 9500 : 10500)
    this.schedule('renew', Math.max(0, next - performance.now()))
  }
}
