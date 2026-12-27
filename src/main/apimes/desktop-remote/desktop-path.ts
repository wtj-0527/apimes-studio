import { timingSafeEqual } from 'node:crypto'
import { mac } from './desktop-path-proof'
export { leasedPathId, resumeSecret, validSecret } from './desktop-path-proof'
import type { DesktopRoute } from '../../../shared/apimes/desktop-remote'
import type { DesktopDelivery } from './desktop-delivery'
import { DesktopPathWindow } from './desktop-path-window'
import { DesktopPathHeartbeat } from './desktop-path-heartbeat'
import { desktopFeature } from './desktop-link-features'
import { DesktopControlStrikes } from './desktop-control-strikes'
import { CarrierClosed, type Carrier, type Candidate, type Hooks } from './desktop-path-types'
export type { Carrier } from './desktop-path-types'
type ActiveMessage = Parameters<DesktopDelivery['receive']>[0] & { type?: string; id?: string }
export class DesktopPath {
  private epoch = 0
  private key: Buffer
  private draining?: Carrier
  private drainTimeout?: NodeJS.Timeout
  private releaseOld() {
    clearTimeout(this.drainTimeout)
    const old = this.draining
    this.draining = undefined
    old?.close()
  }
  private current?: Carrier
  private pending?: Candidate
  private uncertain?: { epoch: number; key: Buffer }
  private expiry?: NodeJS.Timeout
  readonly heartbeat: DesktopPathHeartbeat
  private window?: DesktopPathWindow
  private closed = false
  private controlStrikes = new WeakMap<object, DesktopControlStrikes>()
  constructor(
    private side: 'host' | 'device',
    private context: string,
    secret: string,
    readonly delivery: DesktopDelivery,
    private hooks: Hooks
  ) {
    this.key = Buffer.from(secret, 'base64url')
    this.heartbeat = new DesktopPathHeartbeat(
      hooks.suspect,
      () => hooks.recovered?.(),
      (path, reason) => this.drop(path, reason),
      (id) => this.window?.note(id)
    )
  }
  get active() {
    return this.current
  }
  get busy() {
    return !!this.pending
  }
  get suspected() {
    return this.heartbeat.suspected
  }
  get recovering() {
    return !!this.expiry
  }
  private derive(path: Carrier, epoch: number, key: Buffer) {
    return mac(key, this.context, path.transcript, path.route, epoch)
  }
  private candidate(path: Carrier, epoch: number, key: Buffer) {
    if (this.closed || this.pending || !path.transcript || !this.hooks.online()) {
      throw new Error('invalid_candidate')
    }
    const timer = setTimeout(() => this.drop(path), 10000)
    this.pending = { path, epoch, key, timer }
  }
  propose(path: Carrier) {
    const epoch = (this.uncertain?.epoch ?? this.epoch) + 1
    const key = this.derive(path, epoch, this.key)
    this.candidate(path, epoch, key)
    const alternate = this.uncertain && this.derive(path, epoch, this.uncertain.key)
    path.send(
      JSON.stringify({
        type: 'bind',
        epoch,
        proof: mac(key, 'device').toString('base64url'),
        alternate: alternate && mac(alternate, 'device').toString('base64url')
      })
    )
  }
  receive(path: Carrier, raw: string) {
    try {
      if (this.closed || !this.hooks.live() || raw.length > 16384) {
        throw new Error('inactive')
      }
      if (path === this.draining) {
        return
      }
      const msg = JSON.parse(raw)
      if (path === this.current) {
        return this.receiveActive(path, msg)
      }
      if (
        this.side === 'host' &&
        msg.type === 'check' &&
        this.hooks.online() &&
        typeof msg.id === 'string' &&
        msg.id.length === 36
      ) {
        return path.send(JSON.stringify({ type: 'checked', id: msg.id }))
      }
      const { epoch, proof, type, cursor } = msg
      const check = (key: Buffer, action: string, signature: unknown) => {
        const expected = mac(key, action).toString('base64url')
        return (
          typeof signature === 'string' &&
          signature.length === expected.length &&
          timingSafeEqual(Buffer.from(expected), Buffer.from(signature))
        )
      }
      if (!this.hooks.online() || !Number.isSafeInteger(epoch) || epoch <= this.epoch) {
        throw new Error('stale')
      }
      if (type === 'bind' && this.side === 'host') {
        const key = this.derive(path, epoch, this.key)
        if (!check(key, 'device', proof) && !check(key, 'device', msg.alternate)) {
          throw new Error('proof')
        }
        this.candidate(path, epoch, key)
        path.send(
          JSON.stringify({ type: 'ready', epoch, proof: mac(key, 'host').toString('base64url') })
        )
        return
      }
      const pending = this.pending
      if (!pending || pending.path !== path || pending.epoch !== epoch) {
        throw new Error('unexpected')
      }
      if (type === 'ready' && this.side === 'device') {
        if (!check(pending.key, 'host', proof)) {
          const alternate = this.uncertain && this.derive(path, epoch, this.uncertain.key)
          if (!alternate || !check(alternate, 'host', proof)) {
            throw new Error('proof')
          }
          this.key.fill(0)
          this.key = this.uncertain!.key
          pending.key = alternate
        }
        this.uncertain = { key: pending.key, epoch }
        this.delivery.detach()
        path.send(JSON.stringify({ type: 'commit', epoch, cursor: this.delivery.cursor }))
        return
      }
      if (
        (type === 'commit' && this.side === 'host') ||
        (type === 'done' && this.side === 'device' && this.uncertain?.epoch === epoch)
      ) {
        this.delivery.validate(cursor)
        if (this.side === 'host') {
          path.send(JSON.stringify({ type: 'done', epoch, cursor: this.delivery.cursor }))
        }
        this.commit(pending, cursor)
        return
      }
      throw new Error('unexpected')
    } catch {
      this.drop(path, 'protocol_error')
    }
  }
  private receiveActive(path: Carrier, msg: ActiveMessage) {
    this.releaseOld()
    this.heartbeat.heard()
    if (msg.type === 'bind') {
      const tracker = this.controlStrikes.get(path) ?? new DesktopControlStrikes()
      const strikes = tracker.record(performance.now())
      this.controlStrikes.set(path, tracker)
      if (strikes > 5) {
        throw new Error('control_flood')
      }
      return
    }
    if (msg.type === 'end') {
      return this.hooks.expire('peer_ended')
    }
    if (msg.type === 'ping') {
      return path.send(JSON.stringify({ type: 'pong', id: msg.id }))
    }
    if (msg.type === 'pong') {
      const known = this.window?.pong(msg.id)
      if (!this.heartbeat.pong(msg.id) && known) {
        this.heartbeat.progress()
      }
      this.delivery.wake()
      return
    }
    if (this.uncertain) {
      return
    }
    const confirmed = this.delivery.confirmed
    this.delivery.receive(msg)
    if (this.current === path && this.delivery.confirmed > confirmed) {
      this.heartbeat.progress()
    }
  }
  private commit({ path, key, epoch, timer }: Candidate, cursor: number) {
    clearTimeout(timer)
    clearTimeout(this.expiry)
    this.expiry = undefined
    this.pending = undefined
    this.uncertain = undefined
    const old = this.current
    this.current = path
    this.key.fill(0)
    this.key = key
    this.epoch = epoch
    this.hooks.active(path, this.heartbeat.suspected ? 'route_silent' : 'preferred_route')
    const window = desktopFeature('heartbeat')
      ? new DesktopPathWindow((id) => path.send(JSON.stringify({ type: 'ping', id })))
      : undefined
    this.window = window
    this.delivery.attach(
      cursor,
      (frame) => {
        const text = JSON.stringify(frame)
        try {
          path.send(text)
          window?.wrote(text.length)
        } catch (error) {
          if (!(error instanceof CarrierClosed)) {
            throw error
          }
          this.drop(path)
        }
      },
      () => path.busy() || !!window?.full()
    )
    this.releaseOld()
    if (this.side === 'host' && old) {
      this.draining = old
      this.drainTimeout = setTimeout(() => this.releaseOld(), 12000)
    } else if (old) {
      old.close()
      path.send(JSON.stringify({ ack: this.delivery.cursor }))
    }
    if (desktopFeature('heartbeat') && this.current === path) {
      this.heartbeat.start(path)
    }
  }
  restrict(routes: DesktopRoute[]) {
    if (this.pending && !routes.includes(this.pending.path.route)) {
      this.drop(this.pending.path)
    }
    if (this.current && !routes.includes(this.current.route)) {
      this.drop(this.current, 'route_disabled')
    }
  }
  pause() {
    if (this.pending) {
      this.drop(this.pending.path)
    }
    if (this.current) {
      this.drop(this.current, 'paused')
    }
  }
  drop(path: Carrier, reason = 'path_closed') {
    if (this.closed) {
      return
    }
    if (this.pending?.path === path) {
      clearTimeout(this.pending.timer)
      this.pending = undefined
      if (this.uncertain && this.current) {
        this.drop(this.current)
      }
    }
    if (this.current === path) {
      this.current = undefined
      this.heartbeat.stop()
      this.delivery.detach()
      this.expiry ??= setTimeout(() => this.hooks.expire('recovery_expired'), 90000)
      this.hooks.lost(reason, this.heartbeat.silentMs)
    }
    path.close()
  }
  close() {
    if (this.closed) {
      return
    }
    this.closed = true
    this.releaseOld()
    clearTimeout(this.expiry)
    this.heartbeat.stop()
    clearTimeout(this.pending?.timer)
    this.key.fill(0)
    this.pending?.key.fill(0)
    this.uncertain?.key.fill(0)
    this.delivery.close()
    try {
      this.current?.send(JSON.stringify({ type: 'end' }))
    } catch {}
    this.pending?.path.close()
    this.current?.close()
  }
}
