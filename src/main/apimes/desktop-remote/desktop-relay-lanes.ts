import type WebSocket from 'ws'
import { PeerSocket } from '../../../shared/apimes/p2p/peer-socket'
export class DesktopRelayLanes {
  constructor(
    private socket: () => WebSocket | undefined,
    private stop: () => void
  ) {}
  private lanes: PeerSocket[] = []
  private pending: Buffer[] = []
  private background: Buffer[] = []
  private credits = 4
  queuedBytes() {
    const size = (total: number, frame: Buffer) => total + frame.length
    return this.pending.reduce(size, 0) + this.background.reduce(size, 0)
  }
  congested = () => this.pending.length > 0 || this.background.length > 0 || this.credits < 4
  probeBusy = () => this.pending.length > 0 || this.background.length >= 48
  private partial = ['', '']
  private drain?: NodeJS.Timeout

  reset() {
    clearTimeout(this.drain)
    this.drain = undefined
    this.pending = []
    this.background = []
    this.partial = ['', '']
    this.credits = 4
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
    if (this.credits < 4) {
      this.credits++
    }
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
        if (this.background.length + this.pending.length + Math.ceil(bytes.length / 10240) > 820) {
          return this.stop()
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
