import type { Translate } from '../../i18n/mobile-i18n'
import { currentPath, type NetworkStatus } from '../../transport/connection/connection-route-status'
import { mobileConnectionPathLabel } from '../../transport/connection/mobile-connection-path-label'
import type { MobileConnectionPath } from '../../transport/connection/stable-logical-rpc-client'
import { connectedLabel } from '../../transport/connection/connection-health'

export function connectedRouteLabel(
  path: MobileConnectionPath | undefined,
  t: Translate,
  status = connectedLabel(t)
) {
  return path ? `${status} · ${routeStatusLabel(currentPath('connected', path), t)}` : status
}

export function routeStatusLabel(status: NetworkStatus, t: Translate): string {
  switch (status) {
    case 'direct':
      return mobileConnectionPathLabel('lan', t)
    case 'p2p':
      return mobileConnectionPathLabel('p2p', t)
    case 'relay':
      return mobileConnectionPathLabel('relay', t)
    case 'offline':
      return t('bots.list.offline', 'Offline')
    case 'auth':
      return t('diagnostics.connectionDiagnosticsView.status.authFailed', 'Needs pairing again')
    case 'connecting':
      return t('session.routeHelpers.connecting', 'Connecting')
    case 'reconnecting':
      return t('session.routeHelpers.reconnecting', 'Reconnecting')
    case 'empty':
      return t('diagnostics.connectionDiagnosticsView.noHosts', 'No paired computers.')
    case 'loading':
      return t('common.loading', 'Loading…')
    default:
      return t('common.unknown', 'Unknown')
  }
}
