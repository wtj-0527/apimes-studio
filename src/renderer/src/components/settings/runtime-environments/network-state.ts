export class NetworkGesture {
  private last = 0
  private count = 0
  private id = ''
  tap(id: string, now: number) {
    this.count = id === this.id && now - this.last <= 600 ? this.count + 1 : 1
    this.last = now
    this.id = id
    return this.count === 5
  }
  reset() {
    this.count = 0
    this.id = ''
  }
}
