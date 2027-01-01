import { desktopLinks } from './desktop-links'
import { DesktopRecovery } from './desktop-recovery'
import {
  refusals,
  answerChallenge,
  bypassesRelay,
  isRefusal,
  oldest,
  renewalDelay,
  acquireTicket,
  authenticateRelay,
  type LeaseApi,
  type Ticket
} from './desktop-lease'
import { agentFor, heartbeat } from './desktop-heartbeat'
import { relayChoice } from './desktop-relay-choice'
import type { RunProbe } from './speed-probe'
import type { FirstConnection } from './first-connection'
import { ensureServerClock } from '../../network/server-clock'
import WebSocket from 'ws'
import type { PeerSocket } from '../../../shared/apimes/p2p/peer-socket'
import type { E2EEKeypair } from '../../runtime/rpc/server/pairing/e2ee-keypair'
import type { Grant } from './desktop-api'

const broken = new Set(['network_error', 'socket_close', 'heartbeat_timeout'])

export class DesktopControl extends DesktopRecovery {
  probe?: RunProbe
  private reconnect = () => {
    void acquireTicket(this, true)
      .then((candidate) => this.connect(candidate))
      .catch((error) => this.failed(error, this.reconnect))
  }
  /** Whether the link outlives its relay connection until the ticket ends. */
  get outlivesRelay() {
    const bypassed = bypassesRelay(this.route)
    const kept = this.leased ? bypassed && this.carrying() : this.continuity || bypassed
    return this.live() && this.resumable && kept
  }
  protected disconnected(reason: string) {
    if (this.signal.aborted || !this.ws) {
      return
    }
    this.interrupt(reason)
    desktopLinks.checkProxy?.()
    if (!this.outlivesRelay) {
      this.networkFailure = performance.now() < this.deadline
      this.log.end(reason, this.relayCloseCode)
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
    this.onDataLost?.()
    this.onRelayLost?.()
    this.lanes.reset()
    this.schedule(this.reconnect)
  }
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
          const known = reason === 'peer_offline' || refusals.has(reason) ? reason : 'lease_failed'
          this.log.end(known)
          this.trace(known)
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
  /** Follows the pair to another relay. Without a way to resume, it stays until the link ends. */
  private moves(next: Ticket, opened?: () => void) {
    if (this.authenticated) {
      if (this.outlivesRelay) {
        this.disconnected('relay_moved')
        return true
      }
      return false
    }
    const old = this.ws
    this.ws = undefined
    old?.terminate()
    this.nonce = ''
    this.pulse?.stop()
    for (const timer of [this.renewal, this.readyTimeout]) {
      clearTimeout(timer)
    }
    void this.connect(next, opened).catch((error) => this.failed(error, this.reconnect))
    return true
  }
  private async connect(initial: Ticket, opened?: () => void) {
    const url = new URL('/v1/desktop', initial.relay)
    const origin = url.origin
    const choice =
      initial.relay === this.api.config.relayDirectorUrl
        ? undefined
        : relayChoice(this.grant.grantId)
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
    let confirmed = { deadline: 0, start: 0 }
    const active = () => this.ws === ws && !this.signal.aborted
    const lost = (reason: string) => {
      if (active()) {
        // A close frame is the relay's answer, and a missing partner is not its fault.
        if (broken.has(reason) && [undefined, 1006].includes(this.relayCloseCode)) {
          choice?.failed()
        }
        this.disconnected(reason)
      }
    }
    this.readyTimeout = setTimeout(() => lost('ready_timeout'), opened ? 25000 : 12000)
    const renew = () => {
      const nonce = this.nonce
      void acquireTicket(this, true)
        .then((next) => {
          if (!active() || nonce !== this.nonce) {
            return
          }
          if (!this.live()) {
            return this.end('expired')
          }
          if (next.relay !== initial.relay && this.moves(next, opened)) {
            return
          }
          candidate = oldest(candidate, next)
          authenticateRelay(this, ws, nonce, next.ticket)
          if (this.correlated) {
            // Longer than the relay's 4s check. Its previous attempt may have spent the ticket.
            this.renewal = setTimeout(renew, 5000)
          }
        })
        .catch((error) => {
          if (active() && (nonce === this.nonce || isRefusal(error))) {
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
        this.authorization?.settle()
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
            this.correlated = msg.desktopResumeV2 === true
            this.nonce = msg.nonce
            authenticateRelay(this, ws, this.nonce, initial.ticket)
            break
          case 'host-challenge': {
            if (!this.host) {
              return lost('relay_protocol_error')
            }
            const proof = answerChallenge(this, this.host, origin, msg)
            if (!proof) {
              return lost('relay_protocol_error')
            }
            ws.send(JSON.stringify({ proof }))
            break
          }
          case 'leased': {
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
            const renewable = opened || this.authenticated
            if (renewable) {
              this.arm(candidate.deadline)
            }
            if (this.correlated && this.authenticated && bypassesRelay(this.route)) {
              this.pulse?.renewed()
            }
            if (!this.authenticated) {
              this.relayStage = 'pairing'
            }
            confirmed = candidate
            candidate = undefined
            if (this.authenticated && this.attempts) {
              this.restored('renewed')
            }
            clearTimeout(this.renewal)
            if (renewable) {
              this.renewal = setTimeout(renew, renewalDelay(confirmed.start, this))
            }
            break
          }
          case 'ready':
            if (this.authenticated || confirmed.deadline <= performance.now()) {
              return lost('relay_protocol_error')
            }
            this.pairEpoch++
            choice?.ready()
            this.relayStage = 'paired'
            this.authenticated = true
            clearTimeout(this.readyTimeout)
            if (!opened) {
              this.arm(confirmed.deadline)
              this.renewal = setTimeout(renew, renewalDelay(confirmed.start, this))
              this.restored('reconnected')
              this.onPaired?.()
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
