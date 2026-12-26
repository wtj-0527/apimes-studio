const sessionLimit = 8 * 1024 * 1024 - 65536
// Replayed operations are remembered for at most 2048 * 512 bytes.
const receiveLimit = sessionLimit + 1024 * 1024
const processLimit = 32 * 1024 * 1024
// Kept for short replies, so that a backlog of events cannot cost a request its answer.
const replyReserve = 1024 * 1024
const queueLimit = processLimit - receiveLimit
let retained = 0
let queued = 0

// Sending and receiving are counted apart, and sending always leaves room to finish one message
// that a peer has already started. Sharing one limit made two full queues refuse each other.
export class DesktopBudget {
  private out = 0
  private in = 0
  private paused = false
  get sending() {
    return this.out
  }
  get congested() {
    return this.paused
  }
  fits(bytes: number, reserved: boolean) {
    return (
      this.out + bytes <= sessionLimit + (reserved ? replyReserve : 0) &&
      queued + bytes <= queueLimit - (reserved ? 0 : 2 * replyReserve) &&
      retained + bytes <= processLimit
    )
  }
  send(delta: number) {
    this.out += delta
    queued += delta
    retained += delta
    if (this.out >= sessionLimit * 0.75) {
      this.paused = true
    }
    if (this.out <= sessionLimit * 0.5) {
      this.paused = false
    }
  }
  receive(delta: number) {
    if (delta > 0 && (this.in + delta > receiveLimit || retained + delta > processLimit)) {
      throw new Error('desktop_overflow')
    }
    this.in += delta
    retained += delta
  }
  clear() {
    this.send(-this.out)
    this.receive(-this.in)
  }
}
