import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import type { DesktopRoute } from '../../../shared/apimes/desktop-remote'
import type { DeliveryFrame, DesktopDelivery } from './desktop-delivery'
import { desktopFeature } from './desktop-link-features'
export type Carrier = {
  route: DesktopRoute
  transcript: string
  send: (value: string) => void
  close: () => void
  busy: () => boolean
}
type Hooks = {
  online: () => boolean
  live: () => boolean
  active: (carrier: Carrier) => void
  lost: () => void
  expire: () => void
  suspect: () => void
}
type Candidate = { path: Carrier; epoch: number; key: Buffer; timer: NodeJS.Timeout }
const controlStrikes = new WeakMap<object, { count: number; started: number }>()
export const resumeSecret = () => randomBytes(32).toString('base64url')
export function validSecret(value: unknown): value is string {
  return typeof value === 'string' && /^[\w-]{43}$/.test(value)
}
function mac(key: Buffer, ...fields: unknown[]) {
  return createHmac('sha256', key)
    .update(JSON.stringify(['desktop-resume-v1', ...fields]))
    .digest()
}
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
  private pulse?: NodeJS.Timeout
  private challenge?: string
  private sent = 0
  private rtt = 200
  private misses = 0
  private closed = false
  constructor(
    private side: 'host' | 'device',
    private context: string,
    secret: string,
    readonly delivery: DesktopDelivery,
    private hooks: Hooks
  ) {
    this.key = Buffer.from(secret, 'base64url')
  }
  get active() {
    return this.current
  }
  get busy() {
    return !!this.pending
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
        this.releaseOld()
        if (msg.type === 'bind') {
          const now = performance.now()
          const old = controlStrikes.get(path)
          const strikes =
            !old || now - old.started >= 10000
              ? { count: 1, started: now }
              : { count: old.count + 1, started: old.started }
          controlStrikes.set(path, strikes)
          if (strikes.count > 5) {
            throw new Error('control_flood')
          }
          return
        }
        if (msg.type === 'end') {
          return this.hooks.expire()
        }
        if (msg.type === 'ping') {
          return path.send(JSON.stringify({ type: 'pong', id: msg.id }))
        }
        if (msg.type === 'pong') {
          if (this.challenge && this.challenge === msg.id) {
            this.rtt = 0.75 * this.rtt + 0.25 * (performance.now() - this.sent)
            this.misses = 0
            this.challenge = undefined
            clearTimeout(this.pulse)
            this.pulse = setTimeout(this.tick, 2000)
          }
          return
        }
        if (this.uncertain) {
          return
        }
        return this.delivery.receive(msg as DeliveryFrame)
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
      this.drop(path)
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
    this.hooks.active(path)
    this.delivery.attach(cursor, (frame) => path.send(JSON.stringify(frame)), path.busy)
    this.releaseOld()
    if (this.side === 'host' && old) {
      this.draining = old
      this.drainTimeout = setTimeout(() => this.releaseOld(), 12000)
    } else if (old) {
      path.send(JSON.stringify({ ack: this.delivery.cursor }))
      old.close()
    }
    this.challenge = undefined
    this.misses = 0
    clearTimeout(this.pulse)
    if (desktopFeature('heartbeat')) {
      this.pulse = setTimeout(this.tick, 2000)
    }
  }
  private tick = () => {
    const path = this.current
    if (!path) {
      return
    }
    const timeout = () => Math.min(4000, Math.max(1000 + this.misses * 500, 4 * this.rtt))
    const elapsed = performance.now() - this.sent
    if (this.challenge && elapsed < timeout() + 1000) {
      this.misses++
      if (this.misses === 2) {
        this.hooks.suspect()
      }
      if (this.misses >= 3) {
        return this.drop(path)
      }
    }
    this.challenge = resumeSecret()
    this.sent = performance.now()
    try {
      path.send(JSON.stringify({ type: 'ping', id: this.challenge }))
    } catch {
      return this.drop(path)
    }
    this.pulse = setTimeout(this.tick, timeout())
  }
  restrict(routes: DesktopRoute[]) {
    if (this.pending && !routes.includes(this.pending.path.route)) {
      this.drop(this.pending.path)
    }
    if (this.current && !routes.includes(this.current.route)) {
      this.drop(this.current)
    }
  }
  pause() {
    if (this.pending) {
      this.drop(this.pending.path)
    }
    if (this.current) {
      this.drop(this.current)
    }
  }
  drop(path: Carrier) {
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
      clearTimeout(this.pulse)
      this.delivery.detach()
      this.expiry ??= setTimeout(this.hooks.expire, 90000)
      this.hooks.lost()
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
    clearTimeout(this.pulse)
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
