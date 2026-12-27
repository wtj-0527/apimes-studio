import { RelayShareDeviceOfferMessageSchema } from './relay-control-protocol'

// The offer follows host-hello-ack at once; an older relay never sends one.
const OFFER_WAIT_MS = 1_000

/** Whether this one control's relay takes share-device declarations. */
export class RelayShareDeviceOffer {
  private offered = false
  private settle: (() => void) | null = null
  private settled: Promise<void> = Promise.resolve()

  /** The control is active: its offer is on the way, or never comes. */
  expect(): void {
    this.settled = new Promise((resolve) => {
      this.settle = resolve
      setTimeout(resolve, OFFER_WAIT_MS).unref()
    })
  }

  take(message: Record<string, unknown>): boolean {
    if (!RelayShareDeviceOfferMessageSchema.safeParse(message).success) {
      return false
    }
    this.offered = true
    this.settle?.()
    return true
  }

  async received(): Promise<boolean> {
    if (!this.offered) {
      await this.settled
    }
    return this.offered
  }
}
