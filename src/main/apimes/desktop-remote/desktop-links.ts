import type { AuthenticatedRuntimeChannelOpener } from '../../../shared/remote-runtime/control/remote-runtime-authenticated-channel'
import { RemoteRuntimeClientError } from '../../../shared/remote-runtime/remote-runtime-client-error'
import { DESKTOP_ENDPOINT } from '../../../shared/apimes/desktop-remote'
export const desktopLinks: {
  pairing?: (environmentId: string) => boolean
  retry?: (environmentId: string) => void
  checkProxy?: () => void
  networkChanged?: () => void
  retryScheduled?: (id: string) => void
  shutdown?: () => void
  remove?: (environmentId: string) => void
  open?: (
    environmentId: string,
    hostKey: string,
    caps: readonly string[]
  ) => AuthenticatedRuntimeChannelOpener | undefined
} = {}
export function desktopEndpoint(endpoint: string) {
  return endpoint.startsWith(DESKTOP_ENDPOINT)
}
export function desktopChannel(
  environmentId: string,
  key: string,
  caps: readonly string[]
): AuthenticatedRuntimeChannelOpener {
  return (events) => {
    const open = desktopLinks.open?.(environmentId, key, caps)
    if (!open) {
      return {
        ok: false,
        error: new RemoteRuntimeClientError(
          'relay_credential_unavailable',
          'Desktop access unavailable'
        )
      }
    }
    return open(events)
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
