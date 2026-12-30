// A teammate's connection on a direct route. The relay link stays the one signed-in socket: what it
// may do, and when it ends, is decided there whichever route carries its messages.
import { socketCarrier } from '#shared/apimes/link-path/desktop-carrier'
import type { Payload } from '#shared/apimes/link-path/desktop-delivery'
import { validSecret } from '#shared/apimes/link-path/desktop-path-proof'
import { desktopReplies } from '#shared/apimes/link-path/desktop-reply'
import {
  SHARE_DIRECT_CAPABILITY,
  SharePath,
  type ShareControl
} from '#shared/apimes/link-path/share-path'
import type { PeerSocket } from '#shared/apimes/p2p/peer-socket'
import {
  hasP2pDiagnosticsPort,
  loadP2pDiagnosticsPort
} from '../../../apimes/p2p/p2p-diagnostics-port'
import type { ShareDirectPermits } from '../../../bots/team-share/share-direct-permits'
import type { RpcBinarySender } from '../transports/rpc-binary-sender'
import type { E2EEChannel } from './e2ee/e2ee-channel'
import type { MobileSocketWiring } from './mobile-socket-wiring'
import type {
  AuthenticatedMobileSocket,
  MobileSocketWiringOptions,
  SocketCarriage
} from './mobile-socket-transport'
import { attachPeer, type SessionSocket } from './peer-session'
import { refillingAllowance } from './refilling-allowance'
import { ShareSpeedTests } from './share-speed-tests'

/** Beside the owner's own phones, which have 8 of their own. */
const MAX_SHARE_PEERS = 8
const MAX_PEERS_EACH = 3
const CANDIDATE_MS = 30_000

const peers = new Map<string, { peer: PeerSocket; accountId: string }>()
const takeOffer = refillingAllowance(4, 30_000)

/** Whether another device of `accountId` would be one too many; one that has a place keeps it. */
function full(deviceId: string, accountId: string): boolean {
  const others = [...peers].filter(([id]) => id !== deviceId)
  return (
    others.length >= MAX_SHARE_PEERS ||
    others.filter(([, held]) => held.accountId === accountId).length >= MAX_PEERS_EACH
  )
}

type Host = Pick<MobileSocketWiringOptions, 'onText' | 'onBinary'> & {
  permits: Pick<ShareDirectPermits, 'permitted' | 'follow'>
  wiring: Pick<MobileSocketWiring, 'attachTransport'>
  stillSignedIn: (socket: AuthenticatedMobileSocket) => boolean
}
type Offer = Extract<ShareControl, { t: 'offer' }>

class ShareLink {
  private readonly share: SharePath
  private readonly stopFollowing: () => void
  private readonly takesDirect: boolean
  private readonly tests: ShareSpeedTests
  private offered = false
  private answering = false
  private closed = false
  private key?: string
  private peer?: PeerSocket

  constructor(
    private readonly socket: AuthenticatedMobileSocket,
    channel: E2EEChannel,
    private readonly host: Host
  ) {
    const { transport, clientCapabilities, ws } = socket
    this.takesDirect =
      transport.transport === 'relay' &&
      !transport.carrier &&
      clientCapabilities.some((name) => name === SHARE_DIRECT_CAPABILITY)
    this.share = new SharePath(
      'host',
      socket.device.botShare!.accountId,
      {
        send: (text) => channel.sendText(text),
        transcript: () => socket.transcriptHashB64,
        queued: () => ws.bufferedAmount
      },
      {
        deliver: (body) => this.deliver(body),
        control: (message) => {
          if (message.t === 'offer') {
            void this.answer(message)
          } else if (message.t === 'test') {
            this.tests.take(message.v)
          }
        },
        route: () => {},
        lost: () => {},
        fail: () => {
          this.tests.end()
          ws.close(1011, 'Route failed')
        }
      }
    )
    this.tests = new ShareSpeedTests({
      accountId: socket.device.botShare!.accountId,
      allowed: () => !this.closed && host.stillSignedIn(socket),
      permitted: () => this.permitted,
      queued: () => ws.bufferedAmount,
      reply: (v) => void this.share.control({ t: 'test', v })
    })
    if (this.takesDirect) {
      // After the sign-in that is under way.
      setTimeout(() => this.share.control({ t: 'tests' }), 0)
    }
    // After this sign-in's own reply, which must come first.
    this.stopFollowing = host.permits.follow(
      socket.device.botShare!,
      () => void this.follow(),
      this.takesDirect && hasP2pDiagnosticsPort()
    )
  }

  private get permitted() {
    return !this.closed && this.host.permits.permitted(this.socket.device.botShare!)
  }

  private async follow() {
    const { permitted } = this
    if (!this.takesDirect) {
      return
    }
    if (!permitted) {
      this.peer?.close()
      this.tests.endPeer()
      this.share.dropDirect('not_permitted')
      if (this.offered) {
        this.offered = false
        this.share.control({ t: 'off' })
      }
      return
    }
    if (
      !this.offered &&
      (await loadP2pDiagnosticsPort())?.share &&
      this.permitted &&
      !this.offered
    ) {
      this.offered = this.share.control({ t: 'open' })
    }
  }

  private async answer({ n, key, sdp }: Offer) {
    const answered = await this.negotiate(key, sdp).catch(() => null)
    this.share.control({ t: 'answer', n, sdp: answered })
  }

  private async negotiate(key: string, sdp: string): Promise<string | null> {
    const { deviceId, botShare } = this.socket.device
    const { accountId } = botShare!
    if (
      !this.permitted ||
      this.answering ||
      !validSecret(key) ||
      (this.key ?? key) !== key ||
      typeof sdp !== 'string' ||
      sdp.length > 65_536 ||
      !takeOffer.take(deviceId)
    ) {
      return null
    }
    this.answering = true
    try {
      const port = await loadP2pDiagnosticsPort()
      if (!port?.share || !this.permitted || full(deviceId, accountId)) {
        return null
      }
      this.key = key
      this.share.start(key)
      const answer = await port.share.answer(sdp, (peer) => {
        if (!this.permitted || full(deviceId, accountId)) {
          throw new Error('Session expired')
        }
        peers.get(deviceId)?.peer.close()
        peers.set(deviceId, { peer, accountId })
        this.peer = peer
        const closed = () => {
          if (peers.get(deviceId)?.peer === peer) {
            peers.delete(deviceId)
          }
        }
        attachPeer(this.host.wiring, peer, deviceId, { closed }, (socket) => this.carry(socket))
      })
      return this.permitted ? answer : null
    } finally {
      this.answering = false
    }
  }

  private carry({ ws, transcriptHashB64 }: AuthenticatedMobileSocket): SocketCarriage {
    let write: ((value: string) => void) | undefined
    const carrier = socketCarrier(
      'peer',
      transcriptHashB64 ?? '',
      ws,
      (value) => write?.(value),
      () => false
    )
    const { path } = this.share
    const timer = setTimeout(() => {
      if (path?.active !== carrier) {
        ws.close()
      }
    }, CANDIDATE_MS)
    return {
      text: (value, reply) => {
        write ??= reply
        if (!path || !this.permitted || !this.host.stillSignedIn(this.socket)) {
          return ws.close()
        }
        path.receive(carrier, value)
      },
      close: () => {
        clearTimeout(timer)
        path?.drop(carrier)
      }
    }
  }

  private deliver(body: Payload) {
    const { socket, host } = this
    if (this.closed || !host.stillSignedIn(socket)) {
      return socket.ws.close(4001, 'Unauthorized')
    }
    if (typeof body !== 'string') {
      return host.onBinary(socket, body)
    }
    const { text, binary } = this.replies(body)
    host.onText(socket, body, text, binary)
  }

  receive(text: string): boolean {
    return this.takesDirect && this.share.receive(text)
  }

  /** A request's answers go the way messages go when each is sent, not the way it came in. */
  replies(
    request: string,
    relayText?: (value: string, method?: string) => void,
    relayBinary?: RpcBinarySender
  ): { text: (value: string, method?: string) => void; binary: RpcBinarySender } {
    let numbered: ReturnType<typeof desktopReplies> | undefined
    const direct = () =>
      (numbered ??= desktopReplies(this.share.delivery!, request, () =>
        this.socket.ws.close(1013, 'Outbound reply buffer overflow')
      ))
    return {
      text: (value, method) => {
        if (this.share.numbered) {
          direct().text(value)
        } else {
          relayText?.(value, method)
        }
      },
      binary: (bytes, options) => {
        if (!this.share.numbered) {
          return relayBinary?.(bytes, options) ?? false
        }
        if (options?.dropWhenBacklogged && (this.share.delivery!.congested || !this.share.route)) {
          return 'backlogged'
        }
        return direct().binary(bytes)
      }
    }
  }

  close() {
    this.closed = true
    this.stopFollowing()
    this.tests.end()
    this.share.close()
    this.peer?.close()
  }
}

/** Every teammate's signed-in connection, followed for as long as it lasts. */
export class ShareDirectLinks {
  private readonly links = new Map<SessionSocket, ShareLink>()

  constructor(private readonly host: Host) {}

  open(socket: AuthenticatedMobileSocket, channel: E2EEChannel): void {
    if (socket.device.botShare) {
      this.links.set(socket.ws, new ShareLink(socket, channel, this.host))
    }
  }

  get(ws: SessionSocket): ShareLink | undefined {
    return this.links.get(ws)
  }

  close(ws: SessionSocket): void {
    this.links.get(ws)?.close()
    this.links.delete(ws)
  }
}
