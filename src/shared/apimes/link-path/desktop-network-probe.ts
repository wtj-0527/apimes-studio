import { resumeSecret } from './desktop-path-proof'

const answerMs = 2000
const tickMs = 100
const drainTicks = 5

// One question to a link after the network under it moved. An answer, or anything else the other
// end sent since, keeps the link.
export class NetworkProbe {
  private id?: string
  private timer?: ReturnType<typeof setTimeout>
  private drain?: ReturnType<typeof setTimeout>
  private drained = false
  constructor(private lost: () => void) {}
  start(send: (id: string) => void) {
    this.stop()
    this.id = resumeSecret()
    try {
      send(this.id)
    } catch {
      this.stop()
      return this.lost()
    }
    this.wait(3)
    this.readOld(drainTicks)
  }
  heard() {
    if (this.id && this.drained) {
      this.stop()
    }
  }
  answered(id: unknown) {
    if (!this.id || id !== this.id) {
      return false
    }
    this.stop()
    return true
  }
  stop() {
    clearTimeout(this.timer)
    clearTimeout(this.drain)
    this.id = undefined
    this.drained = false
  }
  // Data that came in before the move may still wait in local buffers. Half a second without a
  // stall reads all of it, so what follows is new.
  private readOld(left: number) {
    const due = performance.now() + tickMs
    this.drain = setTimeout(() => {
      if (performance.now() - due > tickMs) {
        return this.readOld(drainTicks)
      }
      if (left > 1) {
        return this.readOld(left - 1)
      }
      this.drained = true
    }, tickMs)
  }
  private wait(stalls: number) {
    const due = performance.now() + answerMs
    this.timer = setTimeout(() => {
      // After a stall or sleep the answer may still be waiting to be read.
      if (stalls && performance.now() - due > 1000) {
        return this.wait(stalls - 1)
      }
      this.stop()
      this.lost()
    }, answerMs)
  }
}
