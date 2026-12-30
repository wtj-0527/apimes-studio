import type { RunProbe } from './speed-probe'
import type { ProbeResult } from '../../../shared/apimes/desktop-remote'

/** A link that can be measured; without `probe` its other end is too old. */
export type MeasuredLink = { live: () => boolean; signal: AbortSignal; probe?: RunProbe }

export class DesktopMeasurement {
  private current?: { route: string; token: string; controller: AbortController }
  disable(route: string) {
    if (this.current?.route === route) {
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
    token: string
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
    this.current = { token, controller, route }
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
