/** How many direct routes this device opens at once: each takes a hidden window. */
export class DirectPlaces {
  private used = 0
  private readonly waiting = new Set<() => void>()

  constructor(private readonly most: number) {}

  /** Gives back a release, or null when all are taken; `freed` is then called once, when one isn't. */
  take(freed: () => void): (() => void) | null {
    if (this.used >= this.most) {
      this.waiting.add(freed)
      return null
    }
    this.waiting.delete(freed)
    this.used++
    let held = true
    return () => {
      if (!held) {
        return
      }
      held = false
      this.used--
      const waiting = [...this.waiting]
      this.waiting.clear()
      waiting.forEach((next) => next())
    }
  }

  leave(freed: () => void): void {
    this.waiting.delete(freed)
  }
}
