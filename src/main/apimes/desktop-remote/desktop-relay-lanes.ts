import type WebSocket from 'ws'
import { PeerSocket } from '../../../shared/apimes/p2p/peer-socket'
const chunk = 10240
// The relay returns one credit for each frame it passes on, but limits bytes, not frames.
const overhead = 80
const most = 4 * (chunk + 2 + overhead)
export class DesktopRelayLanes {
  constructor(
    private socket: () => WebSocket | undefined,
    private stop: () => void
  ) {}
  private lanes: PeerSocket[] = []
  private pending: Buffer[] = []
  private background: Buffer[] = []
  private sent: number[] = []
  private inflight = 0
  queuedBytes() {
    const size = (total: number, frame: Buffer) => total + frame.length
    return this.pending.reduce(size, 0) + this.background.reduce(size, 0)
  }
  private waiting = () => this.pending.length > 0 || this.background.length > 0
  congested = () => this.waiting() || this.inflight > 0
  // Room for a few messages at once, so that a long round trip does not hold each one back.
  full = () => this.waiting() || this.inflight > most / 2
  probeBusy = () => this.pending.length > 0 || this.background.length >= 48
  private partial = ['', '']
  private drain?: NodeJS.Timeout

  reset() {
    clearTimeout(this.drain)
    this.drain = undefined
    this.pending = []
    this.background = []
    this.partial = ['', '']
    this.sent = []
    this.inflight = 0
  }
  destroy() {
    this.reset()
    this.lanes.forEach((lane) => lane.close())
  }
  receive(raw: Buffer) {
    const index = raw[0]
    if ((index !== 0 && index !== 1) || raw.length < 3) {
      return this.stop()
    }
    const frame = this.partial[index] + raw.subarray(2).toString('ascii')
    if (frame.length > 8388608) {
      return this.stop()
    }
    this.partial[index] = raw[1] ? '' : frame
    if (raw[1]) {
      this.lanes[index]!.receive(frame)
    }
  }
  credit() {
    this.inflight -= this.sent.shift() ?? 0
    if (!this.drain) {
      this.flush()
    }
  }
  private flush = () => {
    this.drain = undefined
    const ws = this.socket()
    if (!ws) {
      return this.stop()
    }
    while (ws.bufferedAmount < 32768) {
      const data = this.pending.length > 0
      const queue = data ? this.pending : this.background
      // Signaling leaves room for data.
      const limit = data ? most : most - chunk
      if (!queue.length || this.inflight + queue[0]!.length + overhead > limit) {
        break
      }
      const frame = queue.shift()!
      this.sent.push(frame.length + overhead)
      this.inflight += frame.length + overhead
      ws.send(frame)
    }
    if (this.pending.length || this.background.length) {
      this.drain = setTimeout(this.flush, 5)
    }
  }
  replaceable = false
  replaceData() {
    this.replaceable = true
    const old = this.lanes[1]
    this.pending = []
    this.partial[1] = ''
    const next = this.lane(1)
    old?.close()
    return next
  }
  lane(index: number) {
    const socket: PeerSocket = new PeerSocket({
      encode: (b) => Buffer.from(b).toString('base64'),
      decode: (s) => Buffer.from(s, 'base64'),
      write: (frame) => {
        if (!this.socket()) {
          socket.receive(`ack:${frame.length}`)
          return
        }
        const bytes = Buffer.from(frame)
        if (this.background.length + this.pending.length + Math.ceil(bytes.length / chunk) > 820) {
          return this.stop()
        }
        for (let start = 0; start < bytes.length; start += chunk) {
          const data = bytes.subarray(start, start + chunk)
          const queue = index === 0 ? this.background : this.pending
          const last = start + data.length === bytes.length
          queue.push(Buffer.concat([Buffer.from([index, last ? 1 : 0]), data]))
        }
        socket.receive(`ack:${frame.length}`)
        if (!this.drain) {
          this.flush()
        }
      },
      dispose: () => {
        if (this.lanes[index] === socket && (index !== 1 || !this.replaceable)) {
          this.stop()
        }
      }
    })
    socket.receive('ready')
    this.lanes[index] = socket
    return socket
  }
}
