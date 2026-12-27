import { resumeSecret } from './desktop-path-proof'

const answerMs = 2000

// One question to a link after the network under it moved. An answer keeps the link.
export class NetworkProbe {
  private id?: string
  private timer?: NodeJS.Timeout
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
    this.id = undefined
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
