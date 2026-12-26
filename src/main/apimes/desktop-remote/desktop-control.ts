import { desktopLinks } from './desktop-links'
import { DesktopRecovery } from './desktop-recovery'
import {
  refusals,
  acquireTicket,
  authenticateRelay,
  type LeaseApi,
  type Ticket
} from './desktop-lease'
import { agentFor, heartbeat } from './desktop-heartbeat'
import type { RunProbe } from './desktop-probe'
import type { FirstConnection } from './first-connection'
import { serverNow, ensureServerClock } from '../../network/server-clock'
import WebSocket from 'ws'
import type { PeerSocket } from '../../../shared/apimes/p2p/peer-socket'
import { answerRelayHostChallenge } from '../../runtime/mobile-cloud-relay/control-channel/relay-host-proof'
import type { E2EEKeypair } from '../../runtime/rpc/server/pairing/e2ee-keypair'
import type { Grant } from './desktop-api'

export class DesktopControl extends DesktopRecovery {
  probe?: RunProbe
  correlated = false
  pairEpoch = 0
  private reconnect = () => {
    void acquireTicket(this, true)
      .then((candidate) => this.connect(candidate))
      .catch((error) => this.failed(error, this.reconnect))
  }
  protected disconnected(reason: string) {
    if (this.signal.aborted || !this.ws) {
      return
    }
    this.interrupt(reason)
    desktopLinks.checkProxy?.()
    if (!this.live() || !this.resumable || (this.route !== 'direct' && this.route !== 'peer')) {
      this.networkFailure = performance.now() < this.deadline
      return this.close()
    }
    const old = this.ws
    this.ws = undefined
    old?.terminate()
    this.authenticated = false
    this.nonce = ''
    this.pulse?.stop()
    for (const timer of [this.renewal, this.readyTimeout, this.retry]) {
      clearTimeout(timer)
    }
    this.onRelayLost?.()
    this.lanes.reset()
    this.schedule(this.reconnect)
  }
  private readyTimeout?: NodeJS.Timeout
  private renewal?: NodeJS.Timeout
  private nonce = ''
  onRelayLost?: () => void
  private pulse?: ReturnType<typeof heartbeat>
  constructor(
    readonly api: LeaseApi,
    readonly grant: Grant,
    private host?: E2EEKeypair,
    private revoked?: () => void,
    readonly offline?: () => void,
    private first?: FirstConnection
  ) {
    super(host ? 'host' : 'device')
  }
  revoke() {
    this.end('revoked')
    this.revoked?.()
  }
  live = () => !this.signal.aborted && this.authorized && this.api.current()
  close = () => {
    if (this.signal.aborted) {
      return
    }
    this.pendingRetry = undefined
    this.lifetime.abort()
    this.negotiate()
    this.pulse?.stop()
    for (const timer of [this.timer, this.retry, this.readyTimeout, this.renewal]) {
      clearTimeout(timer)
    }
    this.ws?.terminate()
    this.lanes.destroy()
  }
  private lease = () => acquireTicket(this)
  async open() {
    const initial = await (this.first?.acquire(this.lease, this.signal) ?? this.lease()).catch(
      (error: unknown) => {
        if (!this.signal.aborted) {
          const reason = error instanceof Error ? error.message : ''
          this.trace(reason === 'peer_offline' || refusals.has(reason) ? reason : 'lease_failed')
          if (reason === 'desktop_account_limit') {
            this.failure = reason
          }
          if (!this.first && !refusals.has(reason) && reason !== 'peer_offline') {
            this.offline?.()
            desktopLinks.checkProxy?.()
          }
        }
        throw error
      }
    )
    this.signal.throwIfAborted()
    this.arm(initial.deadline)
    const signaling = this.lanes.lane(0),
      data = this.lanes.lane(1)
    return new Promise<{ signaling: PeerSocket; data: PeerSocket }>((resolve, reject) => {
      this.signal.addEventListener('abort', () => reject(new Error(this.failure ?? 'closed')), {
        once: true
      })
      void this.connect(initial, () => resolve({ signaling, data })).catch(reject)
    })
  }
  private async connect(initial: Ticket, opened?: () => void) {
    const url = new URL('/v1/desktop', this.api.config.relayDirectorUrl)
    const origin = url.origin
    await ensureServerClock(origin)
    if (!this.live()) {
      throw new Error('expired')
    }
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
    this.relayStage = 'opening'
    this.relayCloseCode = undefined
    const ws = (this.ws = new WebSocket(url, {
      agent: url.protocol === 'wss:' ? agentFor(url.href) : undefined,
      maxPayload: 16384,
      perMessageDeflate: false,
      handshakeTimeout: 5000
    }))
    let candidate: Ticket | undefined = initial
    let confirmed = 0
    const active = () => this.ws === ws && !this.signal.aborted
    const lost = (reason: string) => {
      if (active()) {
        this.disconnected(reason)
      }
    }
    this.readyTimeout = setTimeout(() => lost('ready_timeout'), opened ? 25000 : 12000)
    const renew = () => {
      void acquireTicket(this, true)
        .then((next) => {
          if (!active()) {
            return
          }
          if (!this.live()) {
            return this.end('expired')
          }
          candidate = next
          authenticateRelay(this, ws, this.nonce, next.ticket)
        })
        .catch((error) => {
          if (active()) {
            this.failed(error, renew)
          }
        })
    }
    ws.on('error', () => lost('network_error'))
    ws.on('close', (code) => {
      if (!active()) {
        return
      }
      this.relayCloseCode = code
      if (code === 4005 && !this.signal.aborted) {
        this.failure = 'desktop_account_limit'
        return this.end(this.failure)
      }
      if (code === 4004) {
        return this.revoke()
      }
      if (code === 4003) {
        this.networkFailure = true
        this.end('peer_offline')
        return this.offline?.()
      }
      lost(
        code === 4006
          ? 'relay_ticket_elapsed'
          : code === 1013
            ? 'relay_unavailable'
            : 'socket_close'
      )
    })
    ws.once('open', () => {
      if (active()) {
        this.relayStage = 'challenge'
        this.pulse = heartbeat(ws, this.live, lost)
      }
    })
    ws.on('message', (raw, binary) => {
      if (!active()) {
        return
      }
      try {
        if (!this.live() || !Buffer.isBuffer(raw)) {
          return this.close()
        }
        if (binary) {
          if (!this.authenticated) {
            return lost('relay_protocol_error')
          }
          return this.lanes.receive(raw)
        }
        const msg = JSON.parse(raw.toString())
        switch (msg.type) {
          case 'credit':
            this.lanes.credit()
            break
          case 'challenge':
            this.relayStage = 'authenticating'
            if (this.nonce || typeof msg.nonce !== 'string' || !msg.nonce) {
              return lost('relay_protocol_error')
            }
            this.correlated = msg.correlated === true
            this.nonce = msg.nonce
            authenticateRelay(this, ws, this.nonce, initial.ticket)
            break
          case 'host-challenge': {
            if (!this.host) {
              return lost('relay_protocol_error')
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
              return lost('relay_protocol_error')
            }
            ws.send(JSON.stringify({ proof }))
            break
          }
          case 'leased':
            if (
              this.correlated &&
              (!candidate || msg.requestId !== this.nonce || msg.nonce === this.nonce)
            ) {
              return
            }
            if (!this.nonce || typeof msg.nonce !== 'string' || !msg.nonce) {
              return lost('relay_protocol_error')
            }
            this.nonce = msg.nonce
            if (!candidate || candidate.deadline <= performance.now()) {
              return lost('invalid_lease_ack')
            }
            if (opened || this.authenticated) {
              this.arm(candidate.deadline)
            }
            if (
              this.correlated &&
              this.authenticated &&
              (this.route === 'direct' || this.route === 'peer')
            ) {
              this.pulse?.renewed()
            }
            if (!this.authenticated) {
              this.relayStage = 'pairing'
            }
            confirmed = candidate.deadline
            candidate = undefined
            if (this.authenticated && this.attempts) {
              this.restored('renewed')
            }
            clearTimeout(this.renewal)
            if (opened || this.authenticated) {
              this.renewal = setTimeout(renew, 10000)
            }
            break
          case 'ready':
            if (this.authenticated || confirmed <= performance.now()) {
              return lost('relay_protocol_error')
            }
            this.pairEpoch++
            this.relayStage = 'paired'
            this.authenticated = true
            clearTimeout(this.readyTimeout)
            if (!opened) {
              this.arm(confirmed)
              this.renewal = setTimeout(renew, 10000)
              this.restored('reconnected')
            }
            opened?.()
            break
          default:
            lost('relay_protocol_error')
        }
      } catch {
        lost('relay_protocol_error')
      }
    })
  }
}
