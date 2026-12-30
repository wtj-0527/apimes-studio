import type { RunProbe } from './speed-probe'
import type { ProbeResult } from '../../../shared/apimes/desktop-remote'

/** A link that can be measured; without `probe` its other end is too old. */
export type MeasuredLink = { live: () => boolean; signal: AbortSignal; probe?: RunProbe }

export class DesktopMeasurement {
  private current?: { stoppedBy: string | null; token: string; controller: AbortController }
  disable(route: string) {
    if (this.current?.stoppedBy === route) {
      this.current.controller.abort()
    }
  }
  cancel(token: string) {
    if (this.current?.token === token) {
      this.current.controller.abort()
    }
  }
  async run(
    control: MeasuredLink | undefined,
    route: 'peer' | 'relay',
    token: string,
    /** The route whose switch here stops it; a shared agent's relay link has none. */
    stoppedBy: string | null = route
  ): Promise<ProbeResult> {
    if (this.current) {
      return 'busy'
    }
    if (!control?.live()) {
      return 'failed'
    }
    if (!control.probe) {
      return 'upgrade'
    }
    const controller = new AbortController()
    this.current = { token, controller, stoppedBy }
    const timeout = setTimeout(() => controller.abort(), 20000)
    try {
      return await control.probe(route, AbortSignal.any([controller.signal, control.signal]))
    } catch {
      return 'failed'
    } finally {
      clearTimeout(timeout)
      controller.abort()
      this.current = undefined
    }
  }
}
