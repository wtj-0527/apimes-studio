import type { AuthenticatedRuntimeChannelOpener } from '../../../shared/remote-runtime/control/remote-runtime-authenticated-channel'
import type { MeasuredLink } from './desktop-measurement'
import { RemoteRuntimeClientError } from '../../../shared/remote-runtime/remote-runtime-client-error'
import type {
  ComputerOpenAnswer,
  PendingComputerAsk
} from '../../../shared/connector-computer-contract'
import type { CallComputers } from './same-account-asker'
export { desktopEndpoint } from '../../../shared/apimes/desktop-remote'
export const desktopLinks: {
  pairing?: (environmentId: string) => boolean
  retry?: (environmentId: string) => void
  /** True once this account's saved grants are loaded and none is for this computer. */
  ungranted?: (environmentId: string, hostKey: string) => boolean
  checkProxy?: () => void
  /** False while P2P is off among the routes the user allows here. */
  allowsPeer?: () => boolean
  peerSwitched: Set<() => void>
  /** The link to the host of an agent shared with this account, for a speed test. */
  sharedHost?: (shareId: string) => MeasuredLink | undefined
  /** This computer's way to the account's computers; set while it is one of them. */
  callComputers?: CallComputers
  installMark?: () => Promise<string | null>
  /** The user's switch for computers of the account connecting without a code. */
  allowsDirect?: () => boolean
  /** The key other computers know this one by, once it can answer them. */
  deviceKey?: () => string | undefined
  /** 'later' to be asked again soon; null when there is nothing to send. */
  answerComputer?: (ask: PendingComputerAsk) => Promise<ComputerOpenAnswer | 'later' | null>
  /** Told when `deviceKey` changed. */
  readyChanged?: () => void
  networkChanged?: () => void
  retryScheduled?: (id: string) => void
  shutdown?: () => void
  remove?: (environmentId: string) => void
  open?: (
    environmentId: string,
    hostKey: string,
    caps: readonly string[]
  ) => AuthenticatedRuntimeChannelOpener | undefined
} = { peerSwitched: new Set() }
export function desktopChannel(
  environmentId: string,
  key: string,
  caps: readonly string[]
): AuthenticatedRuntimeChannelOpener {
  return (events) => {
    const open = desktopLinks.open?.(environmentId, key, caps)
    if (open) {
      return open(events)
    }
    // Grants load after startup, sign-in and wake. Only a loaded account can say access is gone.
    return desktopLinks.ungranted?.(environmentId, key)
      ? {
          ok: false,
          error: new RemoteRuntimeClientError(
            'relay_credential_unavailable',
            'Desktop access unavailable'
          )
        }
      : unavailableDesktop('Desktop access is not ready')(events)
  }
}

export function unavailableDesktop(reason: string): AuthenticatedRuntimeChannelOpener {
  return () => ({ ok: false, error: new RemoteRuntimeClientError('unavailable', reason) })
}

export class DesktopRelayInterrupted extends RemoteRuntimeClientError {
  constructor() {
    super('unavailable', 'Desktop relay disconnected')
  }
}
