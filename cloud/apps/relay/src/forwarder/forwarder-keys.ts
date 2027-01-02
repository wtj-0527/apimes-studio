import { sameSecret } from './forwarder-protocol.js'

type Previous = { key: string; until: number }

/** The forwarder's key, and for a while the one it replaces, so both machines can change in turn. */
export class ForwarderKeys {
  private inUse: string
  private told = false

  constructor(
    private readonly current: string,
    private readonly previous?: Previous,
    private readonly now: () => number = Date.now
  ) {
    this.inUse = current
  }

  accepted(): string[] {
    return this.previous && this.now() < this.previous.until
      ? [this.current, this.previous.key]
      : [this.current]
  }

  accepts(bearer: string): boolean {
    const key = this.accepted().find((candidate) => sameSecret(bearer, candidate))
    if (key === undefined) {
      return false
    }
    this.inUse = key
    if (key !== this.current && !this.told) {
      this.told = true
      console.warn(JSON.stringify({ event: 'apimes_relay_forwarder_previous_key_used' }))
    }
    return true
  }

  /** What the forwarder itself signs with now: it knows no other key. */
  forHops(): string {
    return this.accepted().includes(this.inUse) ? this.inUse : this.current
  }
}
