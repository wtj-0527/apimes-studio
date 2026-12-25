import type { RunProbe } from './desktop-probe'
import type { FirstConnection } from './first-connection'
import { serverNow, ensureServerClock } from '../../network/server-clock'
import WebSocket from 'ws'
import { PeerSocket } from '../../../shared/apimes/p2p/peer-socket'
import { answerRelayHostChallenge } from '../../runtime/mobile-cloud-relay/control-channel/relay-host-proof'
import type { E2EEKeypair } from '../../runtime/rpc/server/pairing/e2ee-keypair'
import type { DesktopApi, Grant } from './desktop-api'

type Lease = { serverNow: number; ticket: string; planExpiresAt: number; expiresAt: number }
export class DesktopControl {
  probe?: RunProbe
  readonly lifetime = new AbortController()
  readonly signal = this.lifetime.signal
  failure?: 'desktop_account_limit'
  networkFailure = false
  private disconnected = () => {
    this.networkFailure = !this.signal.aborted && performance.now() < this.deadline
    this.close()
  }
  private deadline = 0
  private timer?: NodeJS.Timeout
  private renewal?: NodeJS.Timeout
  private ws?: WebSocket
  private authenticated = false
  private nonce = ''
  private lanes: PeerSocket[] = []
  private pending: Buffer[] = []
  private background: Buffer[] = []
  private credits = 4
  congested = () => this.pending.length > 0 || this.background.length > 0 || this.credits < 4
  probeBusy = () => this.pending.length > 0 || this.background.length >= 48
  private partial = ['', '']
  private ping?: NodeJS.Timeout
  private drain?: NodeJS.Timeout
  constructor(
    readonly api: Pick<DesktopApi, 'userId' | 'publicKey' | 'sign' | 'current' | 'config'> & {
      call(action: 'lease', data: object): Promise<Lease>
    },
    readonly grant: Grant,
    private host?: E2EEKeypair,
    private revoked?: () => void,
    readonly offline?: () => void,
    private first?: FirstConnection
  ) {}
  bindPeer(peer: PeerSocket) {
    if (!this.live()) {
      peer.close()
    } else {
      this.signal.addEventListener('abort', () => peer.close(), { once: true })
    }
  }
  live = () => !this.signal.aborted && performance.now() < this.deadline && this.api.current()
  close = () => {
    if (this.signal.aborted) {
      return
    }
    this.lifetime.abort()
    for (const timer of [this.timer, this.renewal, this.ping, this.drain]) {
      clearTimeout(timer)
    }
    this.ws?.terminate()
    this.lanes.forEach((lane) => lane.close())
  }
  private lease = async () => {
    const start = performance.now()
    const l = await this.api
      .call('lease', { grantId: this.grant.grantId, revision: 1 })
      .catch((error) => {
        if (error instanceof Error && error.message === 'peer_offline' && !this.signal.aborted) {
          this.offline?.()
        }
        if (error instanceof Error && error.message === 'revoked') {
          this.revoked?.()
        }
        throw error
      })
    if (this.signal.aborted) {
      throw new Error('closed')
    }
    const deadline =
      start + Math.min(30000, l.planExpiresAt - l.serverNow, l.expiresAt - l.serverNow)
    if (!Number.isFinite(deadline) || deadline <= performance.now()) {
      throw new Error('expired')
    }
    this.deadline = deadline
    clearTimeout(this.timer)
    this.timer = setTimeout(this.close, deadline - performance.now())
    return l.ticket
  }
  private auth(ticket: string) {
    const signature = Buffer.from(
      this.api.sign(Buffer.from(`apimes-desktop-relay-v1\n${this.nonce}\n${ticket}`))
    ).toString('base64url')
    this.ws?.send(
      JSON.stringify({
        signature,
        ticket,
        publicKey: this.api.publicKey,
        hostPublicKeyB64: this.grant.hostPublicKeyB64
      })
    )
  }
  private flush = () => {
    this.drain = undefined
    const ws = this.ws
    if (!ws || !this.live()) {
      return this.close()
    }
    if (!this.credits) {
      return
    }
    const queue = this.pending.length ? this.pending : this.background
    if (queue === this.background && this.credits <= 1) {
      return
    }
    if (queue.length && ws.bufferedAmount < 32768) {
      this.credits--
      ws.send(queue.shift()!)
    }
    if (this.pending.length || this.background.length) {
      this.drain = setTimeout(this.flush, 5)
    }
  }
  private lane(index: number) {
    const socket = new PeerSocket({
      encode: (b) => Buffer.from(b).toString('base64'),
      decode: (s) => Buffer.from(s, 'base64'),
      write: (frame) => {
        const bytes = Buffer.from(frame)
        if (
          !this.live() ||
          this.background.length + this.pending.length + Math.ceil(bytes.length / 10240) > 820
        ) {
          return this.close()
        }
        for (let start = 0; start < bytes.length; start += 10240) {
          const data = bytes.subarray(start, start + 10240)
          const queue = index === 0 ? this.background : this.pending
          const last = start + data.length === bytes.length
          queue.push(Buffer.concat([Buffer.from([index, last ? 1 : 0]), data]))
        }
        socket.receive(`ack:${frame.length}`)
        if (!this.drain) {
          this.flush()
        }
      },
      dispose: this.close
    })
    socket.receive('ready')
    this.lanes.push(socket)
    return socket
  }
  async open() {
    const ticket = await (this.first?.acquire(this.lease, this.signal) ?? this.lease())
    const url = new URL('/v1/desktop', this.api.config.relayDirectorUrl)
    const origin = url.origin
    await ensureServerClock(origin)
    if (!this.live()) {
      throw new Error('expired')
    }
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
    const ws = (this.ws = new WebSocket(url, {
      maxPayload: 16384,
      perMessageDeflate: false,
      handshakeTimeout: 5000
    }))
    const signaling = this.lane(0),
      data = this.lane(1)
    return new Promise<{ signaling: PeerSocket; data: PeerSocket }>((resolve, reject) => {
      const timeout = setTimeout(this.disconnected, 25000)
      this.signal.addEventListener(
        'abort',
        () => {
          clearTimeout(timeout)
          reject(new Error(this.failure ?? 'closed'))
        },
        { once: true }
      )
      ws.on('error', this.disconnected)
      ws.on('close', (code) => {
        if (code === 4005 && !this.signal.aborted) {
          this.failure = 'desktop_account_limit'
          return this.close()
        }
        if (code === 4004) {
          this.close()
          return this.revoked?.()
        }
        this.disconnected()
        if (code === 4003) {
          this.offline?.()
        }
      })
      const heartbeat = () => {
        clearTimeout(this.ping)
        this.ping = setTimeout(() => {
          if (!this.live()) {
            return this.close()
          }
          this.ping = setTimeout(this.disconnected, 5000)
          ws.ping()
        }, 5000)
      }
      ws.on('pong', heartbeat)
      ws.once('open', heartbeat)
      ws.on('message', (raw, binary) => {
        try {
          if (!this.live() || !Buffer.isBuffer(raw)) {
            return this.close()
          }
          if (binary) {
            if (!this.authenticated) {
              return this.close()
            }
            const index = raw[0]
            if ((index !== 0 && index !== 1) || raw.length < 3) {
              return this.close()
            }
            const frame = this.partial[index] + raw.subarray(2).toString('ascii')
            if (frame.length > 8388608) {
              return this.close()
            }
            this.partial[index] = raw[1] ? '' : frame
            if (raw[1]) {
              this.lanes[index]!.receive(frame)
            }
            return
          }
          const msg = JSON.parse(raw.toString())
          switch (msg.type) {
            case 'credit':
              if (this.credits < 4) {
                this.credits++
              }
              if (!this.drain) {
                this.flush()
              }
              break
            case 'challenge':
              if (this.nonce || typeof msg.nonce !== 'string' || !msg.nonce) {
                return this.close()
              }
              this.nonce = msg.nonce
              this.auth(ticket)
              break
            case 'host-challenge': {
              if (!this.host) {
                return this.close()
              }
              const proof = answerRelayHostChallenge(msg, {
                now: serverNow,
                relayOrigin: origin,
                userId: this.api.userId,
                profileId: this.grant.grantId,
                organizationId: '',
                relayHostId: this.grant.hostId,
                hostPublicKey: this.host.publicKey,
                hostSecretKey: this.host.secretKey,
                assignmentEpoch: 1,
                resumeRequested: false
              })
              if (!proof) {
                return this.close()
              }
              ws.send(JSON.stringify({ proof }))
              break
            }
            case 'leased':
              if (!this.nonce || typeof msg.nonce !== 'string' || !msg.nonce) {
                return this.close()
              }
              this.nonce = msg.nonce
              clearTimeout(this.renewal)
              this.renewal = setTimeout(
                () =>
                  void this.lease()
                    .then((t) => this.auth(t))
                    .catch(this.close),
                10000
              )
              break
            case 'ready':
              if (!this.renewal || this.authenticated) {
                return this.close()
              }
              this.authenticated = true
              clearTimeout(timeout)
              resolve({ signaling, data })
              break
            default:
              this.close()
          }
        } catch {
          this.close()
        }
      })
    })
  }
}
