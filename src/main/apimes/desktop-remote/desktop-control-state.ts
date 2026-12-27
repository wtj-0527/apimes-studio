import type { DesktopRoute } from '../../../shared/apimes/desktop-remote'
import type { heartbeat } from './desktop-heartbeat'

/** What a control's data path sets on it, and what the relay said about itself. */
export abstract class DesktopControlState {
  /** The relay echoes request ids, so it can resume a session. */
  correlated = false
  pairEpoch = 0
  continuity = false
  /** Routes can change, but only the 30s relay tickets authorize the link: no grace, no resume. */
  leased = false
  /** Whether a route carries data right now. */
  carrying = () => false
  resumable = false
  route?: DesktopRoute
  dataCloseCode?: number
  onRelayLost?: () => void
  onPaired?: () => void
  onDataLost?: () => void
  onPause?: () => void
  onOnline?: () => void
  onNetwork?: () => void
  probeData?: () => void
  preferredRoutes?: DesktopRoute[]
  migrate?: (routes: DesktopRoute[], force: boolean) => void
  directResult?: (success: boolean) => void
  dataBuffered = () => 0
  protected pulse?: ReturnType<typeof heartbeat>
  /** An address this computer used is gone: links that do not answer now are replaced. */
  probeNetwork() {
    this.pulse?.probe()
    this.probeData?.()
  }
}
