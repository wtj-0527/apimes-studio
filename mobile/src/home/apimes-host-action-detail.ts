// APIMes fork layer (docs/apimes/FORK.md): the home host action sheet's address and same-network note,
// kept here so MobileHomeScreen.tsx stays within its line limit.
import { isApimesForkActive } from '../../../src/shared/branding/apimes-fork-mode'
import type { Translate } from '../i18n/mobile-i18n'
import type { HostProfile } from '../host-catalog/host-profile'
import { hostEndpointLabel } from '../transport/hosts/host-endpoint-label'

/** APIMes: a relay-paired host is reached through APIMes; its LAN address stays out of sight. */
export function hostActionEndpointLabel(target: HostProfile, t: Translate): string | null {
  return isApimesForkActive() && target.relay ? null : hostEndpointLabel(target.endpoint, t)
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
