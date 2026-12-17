export class PeerSocket {
  readonly OPEN = 1
  readyState = 0
  bufferedAmount = 0
  onerror?: (event: unknown) => void
  onopen?: () => void
  onmessage?: (event: { data: string | Uint8Array }) => void
  onclose?: (event: { code: number; reason: string; wasClean: boolean }) => void

  constructor(
    private readonly bridge: {
      encode(bytes: Uint8Array): string
      decode(data: string): Uint8Array | null
      write(frame: string): void
      dispose(): void
    }
  ) {}

  send(message: string | Uint8Array | ArrayBuffer, _options?: { binary: boolean }) {
    const frame =
      typeof message === 'string'
        ? `t${message}`
        : `b${this.bridge.encode(
            message instanceof Uint8Array ? message : new Uint8Array(message)
          )}`
    if (
      this.readyState !== 1 ||
      frame.length > 8388608 ||
      this.bufferedAmount + frame.length > 16777216
    ) {
      this.close()
      throw new Error('Peer channel unavailable')
    }
    this.bufferedAmount += frame.length
    this.bridge.write(frame)
  }

  receive(frame: string) {
    if (this.readyState === 3) {
      return
    }
    if (frame === 'ready' && this.readyState === 0) {
      this.readyState = 1
      this.onopen?.()
      return
    }
    if (this.readyState !== 1 || typeof frame !== 'string' || frame.length > 8388608) {
      return this.close()
    }
    if (frame.startsWith('ack:')) {
      const count = Number(frame.slice(4))
      if (!Number.isSafeInteger(count) || count <= 0 || count > this.bufferedAmount) {
        return this.close()
      }
      this.bufferedAmount -= count
      return
    }
    const data =
      frame[0] === 'b'
        ? this.bridge.decode(frame.slice(1))
        : frame[0] === 't'
          ? frame.slice(1)
          : null
    if (data === null) {
      return this.close()
    }
    this.onmessage?.({ data })
  }

  private readonly handlers = new Set<() => void>()
  on(_event: 'close' | 'error', handler: () => void) {
    this.handlers.add(handler)
  }
  off(_event: 'close' | 'error', handler: () => void) {
    this.handlers.delete(handler)
  }
  terminate() {
    this.close()
  }
  close(code = 1000, reason = '') {
    if (this.readyState === 3) {
      return
    }
    this.readyState = 3
    for (const handler of this.handlers) {
      handler()
    }
    this.handlers.clear()
    this.bridge.dispose()
    this.onclose?.({ code, reason, wasClean: code === 1000 })
  }
}
