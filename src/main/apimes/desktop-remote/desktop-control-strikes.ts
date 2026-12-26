export class DesktopControlStrikes {
  private started = 0
  private count = 0
  record(now: number) {
    if (now - this.started >= 10000) {
      this.started = now
      this.count = 0
    }
    this.count++
    return this.count
  }
}
