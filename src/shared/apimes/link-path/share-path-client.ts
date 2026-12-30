import type { DesktopRoute } from '../desktop-remote'
import type { PeerSocket } from '../p2p/peer-socket'
import { createPairedE2EEClientHandshake } from '../../remote-runtime/e2ee/paired-e2ee-client-handshake'
import {
  PairedE2EEV2PhysicalChannel,
  type PairedE2EEClientCredential
} from '../../remote-runtime/relay/client/paired-e2ee-v2-physical-channel'
import type { RelayClientPlatform } from '../../remote-runtime/relay/client/relay-client-platform'
import { socketCarrier } from './desktop-carrier'
import type { Payload } from './desktop-delivery'
import { resumeSecret } from './desktop-path-proof'
import type { Carrier } from './desktop-path-types'
import type { DirectPlaces } from './direct-places'
import { SharePath, type ShareControl } from './share-path'

/** Opens a channel to the host with an offer that `negotiate` answers. Rejects when it can't. */
export type ShareDirectDial = (
  negotiate: (offer: string) => Promise<string>,
  signal: AbortSignal,
  /** Whether both ends turned out to be on one network. */
  onLan: (lan: boolean) => void
) => Promise<PeerSocket>

/** How far a try at a direct route got: the channel, this device's sign-in on it, its check, the wait for
 *  the relay to catch up, and the move itself. */
export type ShareDirectStage = 'dial' | 'sign_in' | 'check' | 'relay_wait' | 'move'

export type ShareDirectTry = {
  stage: ShareDirectStage
  /** Null when the route took over. */
  error: Error | null
  durationMs: number
}

export type ShareDirect = {
  dial: ShareDirectDial
  /** Shared by every link of this device; one that finds none free stays on the relay until one is. */
  places?: DirectPlaces
  /** False while the app is in the background: no new route, and any open one ends. */
  allowed?: () => boolean
  onAllowed?: (listener: () => void) => () => void
  onRoute?: (route: DesktopRoute | undefined) => void
  /** A new link to the host is being dialed. */
  onDialed?: () => void
  /** One try at a direct route ended, whether or not it holds. */
  onTried?: (tried: ShareDirectTry) => void
  /** A try now waits for the relay to catch up; over at `onTried`. Little else should cross it meanwhile. */
  onRelayWait?: () => void
  /** Messages stopped going direct after `heldMs`. */
  onLeft?: (reason: string, heldMs: number) => void
  /** Whether the host lets this device go direct now; told on every change. */
  onOffered?: (offered: boolean) => void
  /** Whether the host takes speed tests while `link` lasts, once that is known; what this returns is
   *  given its answers. */
  onTests?: (link: ShareTestLink, supported: boolean) => ((answer: string) => void) | undefined
}

export type ShareTestLink = {
  signal: AbortSignal
  /** `last`: the word that a test is over, which goes out behind whatever waits. */
  send: (request: string, last?: boolean) => void
}

type Options = {
  platform: RelayClientPlatform
  hostPublicKeyB64: string
  credential: PairedE2EEClientCredential
  relay: ConstructorParameters<typeof SharePath>[2]
  direct: ShareDirect
  deliver: (body: Payload) => void
  /** Part of a message still arriving on the direct route. */
  onBytes?: (count: number) => void
  fail: (error: Error) => void
}

const ANSWER_MS = 15_000
const SIGN_IN_MS = 12_000
const FIRST_RETRY_MS = 2_000
const LONGEST_RETRY_MS = 120_000
const HELD_MS = 60_000
// A direct route takes a hidden window at each end, so only a share in use gets one.
const USED_MS = 60_000
const IDLE_MS = 10 * 60_000
// A speed test never adds to a relay link that is already behind.
const TEST_BACKLOG = 65_536
// A host that takes tests says so right after sign-in, ahead of nearly all else.
const TESTS_KNOWN_MS = 5_000

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

function within<T>(ms: number, work: Promise<T>, reason: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(reason)), ms)
  })
  return Promise.race([work, late]).finally(() => clearTimeout(timer))
}

/** The teammate's end: asks for a direct route while the host offers one, and falls back to Relay. */
export class SharePathClient {
  private readonly share: SharePath
  private readonly lifetime = new AbortController()
  private readonly key = resumeSecret()
  private readonly stopFollowing?: () => void
  private offered = false
  private dialing = false
  private failures = 0
  private offers = 0
  private usedAt = -Infinity
  private tested?: (answer: string) => void
  private untested?: ReturnType<typeof setTimeout>
  private answer?: { n: number; settle: (sdp: string | null) => void }
  private check?: { id: string; settle: () => void }
  private retry?: ReturnType<typeof setTimeout>
  /** When the next try is due; kept while the relay is silent, so its coming back never postpones it. */
  private retryAt?: number
  private directSince?: number
  private fallback?: ReturnType<typeof setTimeout>
  private idle?: ReturnType<typeof setTimeout>
  private lan = false

  constructor(private readonly options: Options) {
    this.share = new SharePath('device', options.hostPublicKeyB64, options.relay, {
      deliver: (body) => {
        if (typeof body !== 'string' || body.length > 4096) {
          this.used()
        }
        options.deliver(body)
      },
      control: (message) => this.control(message),
      route: (route) => {
        clearTimeout(this.fallback)
        if (route === 'peer') {
          this.directSince = performance.now()
        } else {
          this.leftDirect('direct_silent')
        }
        this.tell()
      },
      suspect: () => {
        if (this.share.route === 'peer') {
          this.share.proposeRelay()
        }
      },
      lost: (reason) => {
        this.leftDirect(reason)
        this.tell()
        this.returnToRelay()
        this.plan()
      },
      fail: (reason) => options.fail(new Error(reason))
    })
    options.direct.onDialed?.()
    this.stopFollowing = options.direct.onAllowed?.(() => {
      if (this.options.direct.allowed?.() === false) {
        this.share.dropDirect('switched_off')
      } else {
        this.planAfresh()
      }
    })
  }

  receive(text: string): boolean {
    if (this.options.direct.onTests) {
      this.untested ??= setTimeout(() => this.tests(false), TESTS_KNOWN_MS)
    }
    const wasQuiet = !this.share.relayHeard
    const taken = this.share.receive(text)
    if (wasQuiet) {
      // No try is planned while the relay is silent, and a share in steady use plans none by itself.
      this.plan()
    }
    return taken
  }

  /** Null when the message goes on the Relay link as it is. */
  send(body: Payload): boolean | null {
    if (typeof body !== 'string' || !body.includes('"method":"status.get"')) {
      this.used()
    }
    return this.share.numbered ? this.share.send(body) : null
  }

  get backlogBytes() {
    return this.share.delivery?.bytes ?? 0
  }

  retire(id: string) {
    this.share.delivery?.retire(id)
  }

  close() {
    if (this.lifetime.signal.aborted) {
      return
    }
    this.lifetime.abort()
    clearTimeout(this.retry)
    clearTimeout(this.fallback)
    clearTimeout(this.idle)
    clearTimeout(this.untested)
    this.stopFollowing?.()
    this.leftDirect('link_closed')
    this.options.direct.places?.leave(this.placeFreed)
    this.answer?.settle(null)
    this.share.close()
    this.options.direct.onRoute?.(undefined)
  }

  private tell() {
    const { route } = this.share
    this.options.direct.onRoute?.(route === 'peer' && this.lan ? 'direct' : (route ?? 'relay'))
  }

  private leftDirect(reason: string) {
    if (this.directSince !== undefined) {
      this.options.direct.onLeft?.(reason, Math.round(performance.now() - this.directSince))
      this.directSince = undefined
    }
  }

  private used() {
    const since = performance.now() - this.usedAt
    this.usedAt = performance.now()
    if (since > USED_MS) {
      this.plan()
    }
  }

  private control(message: ShareControl) {
    if (message.t === 'open') {
      this.offered = true
      this.options.direct.onOffered?.(true)
      this.planAfresh()
    } else if (message.t === 'off') {
      this.offered = false
      this.options.direct.onOffered?.(false)
      this.share.dropDirect('not_offered')
    } else if (message.t === 'answer' && message.n === this.answer?.n) {
      this.answer.settle(message.sdp)
    } else if (message.t === 'tests') {
      clearTimeout(this.untested)
      this.tests(true)
    } else if (message.t === 'test') {
      this.tested?.(message.v)
    } else if (message.t === 'moved') {
      // The host may have moved on a route that died before this end saw it.
      this.returnToRelay()
    }
  }

  private tests(supported: boolean) {
    this.tested ??= this.options.direct.onTests?.(
      { signal: this.lifetime.signal, send: (request, last) => this.sendTest(request, last) },
      supported
    )
  }

  private sendTest(v: string, last = false) {
    if (!last && this.options.relay.queued() > TEST_BACKLOG) {
      throw new Error('busy')
    }
    if (!this.share.control({ t: 'test', v })) {
      throw new Error('closed')
    }
  }

  private returnToRelay(tries = 0) {
    clearTimeout(this.fallback)
    if (this.lifetime.signal.aborted || !this.share.needsRoute) {
      return
    }
    this.share.proposeRelay()
    this.fallback = setTimeout(
      () => this.returnToRelay(tries + 1),
      Math.min(4_000, 250 * 2 ** tries)
    )
  }

  private get wanted() {
    return (
      this.offered &&
      !this.lifetime.signal.aborted &&
      this.options.direct.allowed?.() !== false &&
      this.share.relayHeard
    )
  }

  private planAfresh() {
    this.failures = 0
    this.retryAt = undefined
    this.plan()
  }

  private plan() {
    clearTimeout(this.retry)
    if (!this.wanted || this.dialing || this.share.route === 'peer') {
      return
    }
    const now = performance.now()
    this.retryAt ??=
      now + (this.failures ? Math.min(LONGEST_RETRY_MS, FIRST_RETRY_MS * 2 ** this.failures) : 0)
    const wait = Math.max(250, this.retryAt - now)
    this.retry = setTimeout(() => void this.upgrade(), wait + Math.random() * 250)
  }

  private readonly placeFreed = () => this.plan()

  private async upgrade() {
    if (!this.wanted || this.dialing || performance.now() - this.usedAt > USED_MS) {
      return
    }
    const { places } = this.options.direct
    const release = places?.take(this.placeFreed)
    if (release === null) {
      return
    }
    this.dialing = true
    this.retryAt = undefined
    const since = performance.now()
    let stage: ShareDirectStage = 'dial'
    let failed: Error | null = null
    let socket: PeerSocket | undefined
    try {
      socket = await this.options.direct.dial(
        (sdp) => this.ask(sdp),
        this.lifetime.signal,
        (lan) => {
          this.lan = lan
          if (this.share.route === 'peer') {
            this.tell()
          }
        }
      )
      if (release) {
        socket.on('close', release)
      }
      stage = 'sign_in'
      const carrier = await this.signIn(socket)
      stage = 'check'
      await this.verify(carrier)
      stage = 'relay_wait'
      if (!this.share.numbered) {
        this.options.direct.onRelayWait?.()
        await this.share.relayCaughtUp()
      }
      for (
        let i = 0;
        i < 600 && this.share.path?.active && this.share.delivery?.transferring;
        i++
      ) {
        await pause(20)
      }
      if (!this.wanted || socket.readyState !== 1 || this.share.path?.busy) {
        throw new Error('stale')
      }
      stage = 'move'
      this.share.start(this.key).propose(carrier)
      for (let i = 0; i < 100 && this.share.path?.active !== carrier; i++) {
        if (socket.readyState !== 1) {
          throw new Error('closed')
        }
        await pause(100)
      }
      if (this.share.path?.active !== carrier) {
        throw new Error('unbound')
      }
      this.hold(carrier)
    } catch (error) {
      failed = error instanceof Error ? error : new Error('unknown')
      this.failures++
      socket?.close()
      release?.()
    } finally {
      this.dialing = false
      this.options.direct.onTried?.({
        stage,
        error: failed,
        durationMs: Math.round(performance.now() - since)
      })
      this.returnToRelay()
      this.plan()
    }
  }

  /** Only a route that lasts clears the wait before the next try; one nobody uses is let go. */
  private hold(carrier: Carrier) {
    this.failures++
    clearTimeout(this.idle)
    const since = performance.now()
    const look = () => {
      if (this.share.path?.active !== carrier) {
        return
      }
      if (performance.now() - since >= HELD_MS) {
        this.failures = 0
      }
      if (performance.now() - this.usedAt > IDLE_MS) {
        this.usedAt = -Infinity
        return this.share.dropDirect('idle')
      }
      this.idle = setTimeout(look, HELD_MS)
    }
    this.idle = setTimeout(look, HELD_MS)
  }

  private async ask(sdp: string): Promise<string> {
    const n = ++this.offers
    const answered = new Promise<string | null>((settle) => {
      this.answer = { n, settle }
    })
    if (!this.share.control({ t: 'offer', n, key: this.key, sdp })) {
      throw new Error('signaling')
    }
    const answer = await within(ANSWER_MS, answered, 'timeout')
    if (!answer) {
      throw new Error('refused')
    }
    return answer
  }

  /** The host proves its key and this device its own again, on the new channel itself. */
  private signIn(socket: PeerSocket): Promise<Carrier> {
    const { platform, hostPublicKeyB64, credential } = this.options
    const signedIn = new Promise<Carrier>((resolve, reject) => {
      const channel = new PairedE2EEV2PhysicalChannel({
        handshake: createPairedE2EEClientHandshake({
          primitives: platform.primitives,
          hostPublicKeyB64,
          framing: 'v2',
          transport: 'direct'
        }),
        socket,
        credential,
        decodeBinary: platform.decodeBinary,
        inflateFrame: platform.inflateFrame,
        onAuthenticated: () => {
          carrier = socketCarrier(
            'peer',
            channel.getTranscriptHashB64() ?? '',
            socket,
            (value) => {
              if (!channel.sendText(value)) {
                socket.close()
                throw new Error('closed')
              }
            },
            () => false
          )
          resolve(carrier)
        },
        onText: (text) => {
          if (this.check && text.includes(this.check.id)) {
            this.check.settle()
          } else if (carrier) {
            this.options.onBytes?.(text.length)
            this.share.path?.receive(carrier, text)
          }
        },
        onBinary: () => socket.close(),
        onError: () => socket.close()
      })
      let carrier: Carrier | undefined
      socket.onmessage = ({ data }) => void channel.handleMessage(data)
      socket.onclose = () => {
        channel.dispose()
        reject(new Error('closed'))
        if (carrier) {
          this.share.path?.drop(carrier)
        }
      }
      channel.start()
    })
    return within(SIGN_IN_MS, signedIn, 'timeout')
  }

  private async verify(carrier: Carrier) {
    for (let round = 0; round < 2; round++) {
      if (round) {
        await pause(1_000)
      }
      const id = resumeSecret().slice(0, 36)
      const checked = new Promise<void>((settle) => {
        this.check = { id, settle }
      })
      try {
        carrier.send(JSON.stringify({ type: 'check', id }))
        await within(2_000, checked, 'timeout')
      } finally {
        this.check = undefined
      }
    }
  }
}
