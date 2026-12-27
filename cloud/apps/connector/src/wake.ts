import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import { WebSocketServer, type WebSocket } from 'ws'
import {
  CONNECTOR_SHARES_CHANGED_FRAME,
  CONNECTOR_WAKE_CLOSE_CODE,
  CONNECTOR_WAKE_FRAME,
  CONNECTOR_WAKE_KEEPALIVE_ACK_FRAME,
  CONNECTOR_WAKE_KEEPALIVE_FRAME,
  CONNECTOR_WAKE_KEEPALIVE_INTERVAL_MS,
  CONNECTOR_WAKE_MAX_INBOUND_FRAME_BYTES,
  CONNECTOR_WAKE_PATH
} from '@apimes-cloud/connector-contract'
import type { Owner } from './outbox.js'

const MAX_SOCKETS = 20000
const MAX_ACCOUNT_SOCKETS = 110
const SILENT_MS = CONNECTOR_WAKE_KEEPALIVE_INTERVAL_MS * 3
const keyOf = (owner: Owner) => owner.join(':')

type Who = { owner: Owner; session: string; email: string | null }
type Open = Who & { socket: WebSocket; heardAt: number }

/** One held request per computer, and one socket per computer that only says "poll now". */
export class WakeHub {
  private readonly polls = new Map<string, () => void>()
  private readonly open = new Map<string, Open>()
  private readonly later = new Map<string, { at: number; timer: ReturnType<typeof setTimeout> }>()
  private readonly changes = new Set<(account: string) => void>()
  private readonly wss = new WebSocketServer({
    noServer: true,
    perMessageDeflate: false,
    maxPayload: CONNECTOR_WAKE_MAX_INBOUND_FRAME_BYTES
  })
  private readonly timer = setInterval(() => this.dropSilent(Date.now()), 30000)

  constructor(
    /** The offer's address; null, no socket is offered or taken. */
    readonly url: string | null,
    private readonly nextReady: (owner: Owner, now: number) => number | null
  ) {
    this.timer.unref()
  }
  /** What a hello or a register answers a computer that takes it. */
  get offer() {
    return this.url ? { wakeUrl: this.url, safetyPollMs: 120000 } : undefined
  }
  close() {
    clearInterval(this.timer)
    for (const { timer } of this.later.values()) {
      clearTimeout(timer)
    }
    for (const { socket } of this.open.values()) {
      socket.terminate()
    }
  }

  isPolling(owner: Owner) {
    return this.polls.has(keyOf(owner))
  }
  isOnline(owner: Owner) {
    return this.polls.has(keyOf(owner)) || this.open.has(keyOf(owner))
  }
  poll(owner: Owner, done: () => void) {
    const key = keyOf(owner)
    this.polls.set(key, done)
    return () => {
      if (this.polls.get(key) === done) {
        this.polls.delete(key)
      }
    }
  }

  /** Something was queued for this computer: now, and again when what is held back is due. */
  wake(owner: Owner) {
    const key = keyOf(owner)
    this.polls.get(key)?.()
    this.open.get(key)?.socket.send(CONNECTOR_WAKE_FRAME)
    const now = Date.now()
    const at = this.nextReady(owner, now)
    const set = this.later.get(key)
    if (at === null || (set && set.at <= at)) {
      return
    }
    clearTimeout(set?.timer)
    const timer = setTimeout(() => {
      this.later.delete(key)
      this.wake(owner)
    }, at - now)
    timer.unref()
    this.later.set(key, { at, timer })
  }

  /** This computer should read its shares, or its phones' requests, again. */
  hostChanged(owner: Owner) {
    this.open.get(keyOf(owner))?.socket.send(CONNECTOR_SHARES_CHANGED_FRAME)
  }
  /** The email a sign-in has verified by now; its socket may have opened before. */
  verified(session: string, email: string | null) {
    for (const entry of this.open.values()) {
      if (entry.session === session) {
        entry.email = email
      }
    }
  }
  /** What is shared with this email, once taken by this account, changed. */
  guestChanged(guest: { account: string | null; email: string | null }) {
    for (const { socket, owner, email } of this.open.values()) {
      if (guest.email && email === guest.email && (!guest.account || owner[0] === guest.account)) {
        socket.send(CONNECTOR_SHARES_CHANGED_FRAME)
      }
    }
    if (guest.account) {
      for (const changed of [...this.changes]) {
        changed(guest.account)
      }
    }
  }
  onGuestChange(listener: (account: string) => void) {
    this.changes.add(listener)
    return () => this.changes.delete(listener)
  }

  /** Takes a socket whose token was checked; one already open for the same computer gives way. */
  accept(
    request: IncomingMessage,
    raw: Duplex,
    head: Buffer,
    who: Who,
    hold: (cut: () => void) => () => void
  ) {
    const { owner } = who
    const mine = [...this.open.values()].filter((each) => each.owner[0] === owner[0]).length
    if (this.open.size >= MAX_SOCKETS || mine >= MAX_ACCOUNT_SOCKETS) {
      return refuseUpgrade(raw, 503, 'Retry-After: 60\r\n')
    }
    this.wss.handleUpgrade(request, raw, head, (socket) => {
      const key = keyOf(owner)
      this.open.get(key)?.socket.close(CONNECTOR_WAKE_CLOSE_CODE.REPLACED)
      const entry: Open = { ...who, socket, heardAt: Date.now() }
      this.open.set(key, entry)
      const release = hold(() => socket.close(CONNECTOR_WAKE_CLOSE_CODE.BAD_TOKEN))
      socket.on('message', (data) => {
        entry.heardAt = Date.now()
        if (data.toString() === CONNECTOR_WAKE_KEEPALIVE_FRAME) {
          socket.send(CONNECTOR_WAKE_KEEPALIVE_ACK_FRAME)
        }
      })
      // An oversized frame ends here too; 'close' follows with its code.
      socket.on('error', () => {})
      socket.on('close', () => {
        release()
        if (this.open.get(key) === entry) {
          this.open.delete(key)
        }
      })
      // Whatever came while it was away.
      socket.send(CONNECTOR_WAKE_FRAME)
    })
  }
  private dropSilent(now: number) {
    for (const { socket, heardAt } of this.open.values()) {
      if (now - heardAt > SILENT_MS) {
        socket.terminate()
      }
    }
  }
}

export function refuseUpgrade(raw: Duplex, status: number, headers = '') {
  raw.end(`HTTP/1.1 ${status} Refused\r\nConnection: close\r\nContent-Length: 0\r\n${headers}\r\n`)
}
export const isWakePath = (url: string | undefined) => url?.split('?')[0] === CONNECTOR_WAKE_PATH
