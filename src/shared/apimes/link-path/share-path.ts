import { sharedAgentPool } from './desktop-budget'
import { DesktopDelivery, type Payload } from './desktop-delivery'
import { DesktopPath } from './desktop-path'
import { CarrierClosed, type Carrier } from './desktop-path-types'
import type { DesktopRoute } from '../desktop-remote'

/** A client that sends this reads the `~` frames below; without it neither end ever writes one. */
export const SHARE_DIRECT_CAPABILITY = 'bots.share-direct.v1'

const ALIVE_MS = 8_000
const TICK_MS = 4_000
/** A Relay link silent this long no longer vouches for the direct one. */
export const RELAY_SILENCE_MS = 20_000
const RELAY_QUEUE = 65_536
// The word that the other end moved may only be slow, behind much on the Relay link: never a reason to end.
const UNMOVED_DIRECT_MS = 8_000
const CATCH_UP_MS = 20_000
const CAUGHT_UP_MS = UNMOVED_DIRECT_MS / 2

export type ShareControl =
  | { t: 'open' }
  | { t: 'off' }
  | { t: 'offer'; n: number; key: string; sdp: string }
  | { t: 'answer'; n: number; sdp: string | null }
  | { t: 'moved' }
  // The host sends back what it got, on older builds too; `n` says which check an echo answers.
  | { t: 'alive'; n?: number }
  /** The host takes speed tests on this link; older ends pass over both of these. */
  | { t: 'tests' }
  | { t: 'test'; v: string }

type RelayLink = {
  send: (text: string) => boolean
  transcript: () => string | null
  queued: () => number
}
type Hooks = {
  deliver: (body: Payload) => void
  control: (message: ShareControl) => void
  route: (route: DesktopRoute) => void
  suspect?: () => void
  lost: (reason: string) => void
  fail: (reason: string) => void
}

/**
 * One share's connection, on whichever route carries it. The Relay link stays open under it: it
 * signed the device in, it carries the offers, and the direct route ends when it does. Until a first
 * direct route holds, everything goes over that link as it always did. From then on both ends number
 * what they send, so moving to another route neither loses nor repeats anything.
 */
export class SharePath {
  path?: DesktopPath
  delivery?: DesktopDelivery
  private moved = false
  private peerMoved = false
  private relayCount = 0
  private relayCarrier?: Carrier
  private heardAt = performance.now()
  private aliveAt = 0
  private timer?: ReturnType<typeof setInterval>
  private unmoved?: ReturnType<typeof setTimeout>
  private checks = 0
  private echoed?: () => void
  private closed = false
  /** Why this end is leaving the direct route, while it does. */
  private dropped?: string

  constructor(
    private readonly side: 'host' | 'device',
    /** Who is at the other end: what waits for one person never takes another's room. */
    private readonly person: string,
    private readonly relay: RelayLink,
    private readonly hooks: Hooks
  ) {}

  get route(): DesktopRoute | undefined {
    return this.path?.active?.route
  }
  /** Whether messages are numbered now, so must go through `send`. */
  get numbered() {
    return this.moved
  }
  /** Either end numbers its messages, so a route must carry them. */
  get needsRoute() {
    return (this.moved || this.peerMoved) && !this.path?.active
  }
  get relayHeard() {
    return performance.now() - this.heardAt < RELAY_SILENCE_MS
  }

  start(key: string): DesktopPath {
    if (this.path) {
      return this.path
    }
    const delivery = new DesktopDelivery(
      this.side,
      (body) => this.hooks.deliver(body),
      () => this.hooks.fail('delivery_failed'),
      // Numbered messages can overtake what the other end had already put on the Relay link.
      { pool: sharedAgentPool(this.side, this.person), hold: !this.peerMoved }
    )
    this.delivery = delivery
    this.path = new DesktopPath(this.side, 'share', key, delivery, {
      online: () => !this.closed,
      live: () => !this.closed,
      active: (carrier) => {
        if (!this.moved) {
          this.control({ t: 'moved' })
          this.moved = true
          this.awaitMoved()
        }
        this.watch()
        this.hooks.route(carrier.route)
      },
      suspect: () => this.hooks.suspect?.(),
      lost: (reason) => this.hooks.lost(this.dropped ?? reason),
      expire: (reason) => this.hooks.fail(reason)
    })
    return this.path
  }

  /** The device's, before it moves: until a round trip on the Relay link is quick enough for each end's
   *  word that it moved to arrive in time, as that word goes behind all the link still holds. */
  async relayCaughtUp(): Promise<void> {
    const until = performance.now() + CATCH_UP_MS
    let asked: number
    do {
      asked = performance.now()
      let timer: ReturnType<typeof setTimeout> | undefined
      await new Promise<void>((resolve, reject) => {
        this.echoed = resolve
        timer = setTimeout(() => reject(new Error('relay_busy')), until - asked)
        this.checks += 1
        this.control({ t: 'alive', n: this.checks })
      }).finally(() => clearTimeout(timer))
    } while (performance.now() - asked > CAUGHT_UP_MS)
  }

  control(message: ShareControl): boolean {
    return !this.closed && this.relay.send(`~${JSON.stringify(message)}`)
  }

  send(body: Payload): boolean {
    return this.delivery?.send(body) ?? false
  }

  /** Takes what arrived on the Relay link; false for a message that isn't one of these frames. */
  receive(text: string): boolean {
    this.heardAt = performance.now()
    if (!text.startsWith('~')) {
      return false
    }
    if (!this.closed) {
      try {
        this.take(text)
      } catch {
        this.hooks.fail('invalid_frame')
      }
    }
    return true
  }

  private take(text: string) {
    if (text[1] !== '{') {
      const colon = text.indexOf(':')
      return this.receiveRelay(Number(text.slice(1, colon)), text.slice(colon + 1))
    }
    const message: ShareControl = JSON.parse(text.slice(1))
    if (message.t === 'moved') {
      this.peerMoved = true
      clearTimeout(this.unmoved)
      this.delivery?.release()
    } else if (message.t === 'alive' && this.side === 'host') {
      this.control(message)
    } else if (message.t === 'alive' && message.n === this.checks) {
      this.echoed?.()
    }
    this.hooks.control(message)
  }

  private receiveRelay(count: number, raw: string) {
    if (!this.path || !Number.isSafeInteger(count) || count < this.relayCount) {
      return
    }
    if (count > this.relayCount) {
      // Only the device opens one; the host answers on the number it named.
      if (this.side === 'device') {
        return
      }
      this.relayCount = count
      this.relayCarrier = this.newRelay(count)
    }
    if (this.relayCarrier) {
      this.path.receive(this.relayCarrier, raw)
    }
  }

  private newRelay(count: number): Carrier {
    let open = true
    const carrier: Carrier = {
      route: 'relay',
      transcript: this.relay.transcript() ?? '',
      send: (value) => {
        if (!open || this.closed || !this.relay.send(`~${count}:${value}`)) {
          throw new CarrierClosed()
        }
      },
      busy: () => this.relay.queued() > RELAY_QUEUE,
      close: () => {
        open = false
        if (this.relayCarrier === carrier) {
          this.relayCarrier = undefined
        }
      }
    }
    return carrier
  }

  /** The device puts the numbered messages back on the Relay link. */
  proposeRelay() {
    if (this.closed || !this.path || this.path.busy || this.route === 'relay') {
      return
    }
    this.relayCarrier = this.newRelay(++this.relayCount)
    this.path.propose(this.relayCarrier)
  }

  dropDirect(reason: string) {
    this.dropped = reason
    this.path?.restrict(['relay'])
    this.dropped = undefined
  }

  private awaitMoved() {
    if (this.peerMoved) {
      return
    }
    this.unmoved = setTimeout(() => this.dropDirect('unconfirmed'), UNMOVED_DIRECT_MS)
  }

  // A closed Relay link ends everything at once; this finds one that only went quiet.
  private watch() {
    this.timer ??= setInterval(() => {
      if (this.route !== 'peer') {
        clearInterval(this.timer)
        this.timer = undefined
        return
      }
      if (!this.relayHeard) {
        this.dropDirect('relay_silent')
      } else if (this.side === 'device' && performance.now() - this.aliveAt >= ALIVE_MS) {
        this.aliveAt = performance.now()
        this.control({ t: 'alive' })
      }
    }, TICK_MS)
  }

  close() {
    if (this.closed) {
      return
    }
    this.closed = true
    clearInterval(this.timer)
    clearTimeout(this.unmoved)
    this.path?.close()
  }
}
