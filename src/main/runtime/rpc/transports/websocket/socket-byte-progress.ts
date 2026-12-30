import type { Socket } from 'node:net'

export type ByteCounters = Pick<Socket, 'bytesRead' | 'bytesWritten' | 'writableLength'>

/** Tells a slow peer from a gone one: a half-received frame or a draining backlog fires no message event. */
export class SocketByteProgress {
  private received: number
  private flushed: number
  private backlogged = false

  constructor(private readonly socket: ByteCounters) {
    this.received = socket.bytesRead
    this.flushed = socket.bytesWritten - socket.writableLength
  }

  /** Whether the peer moved bytes since the last call. */
  advanced(): boolean {
    const received = this.socket.bytesRead
    const flushed = this.socket.bytesWritten - this.socket.writableLength
    // A dead peer's kernel buffer still takes writes; only draining a full one needs its acknowledgement.
    const moved = received > this.received || (this.backlogged && flushed > this.flushed)
    this.received = received
    this.flushed = flushed
    this.backlogged = this.socket.writableLength > 0
    return moved
  }
}
