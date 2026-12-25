import { isApimesForkActive } from '../../../src/shared/branding/apimes-fork-mode'
import type { Translate } from '../i18n/mobile-i18n'
import { connectedRouteLabel } from '../components/host-connection/route-status-label'
import { verdictDisplayLabel } from '../transport/connection/connection-health'
import type { MobileConnectionPath } from '../transport/connection/stable-logical-rpc-client'
import type { classifyHomeHostConnection } from './home-host-connection-projection'

export function hostActionStatus(
  connection: ReturnType<typeof classifyHomeHostConnection>,
  path: MobileConnectionPath | undefined,
  t: Translate
) {
  const status = verdictDisplayLabel(connection.verdict, t)
  return connection.state === 'connected' ? connectedRouteLabel(path, t, status) : status
}

/** The why behind a row's "same Wi-Fi only". */
export function sameNetworkOnlyNote(t: Translate): string {
  return isApimesForkActive()
    ? t(
        'apimes.home.sameNetworkOnly',
        'Connects on the same network only. To connect from anywhere, sign in to APIMes on your computer and pair again.'
      )
    : t(
        'home.screen.sameNetworkOnly',
        'Connects on the same Wi-Fi or Tailscale. To connect from anywhere, sign in to APIMes on your computer and pair again.'
      )
}
