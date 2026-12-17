import type { Translate } from '../../i18n/mobile-i18n'
import type { MobileConnectionPath } from './stable-logical-rpc-client'
import { isApimesForkActive } from '../../../../src/shared/branding/apimes-fork-mode'

/** APIMes: the relay is APIMes's, and it is the usual way in, so it is named in the user's language. */
function relayLabel(t: Translate): string {
  return isApimesForkActive() ? t('apimes.connection.relay', 'Premium Relay') : 'Orca Relay'
}

export function mobileConnectionPathLabel(path: MobileConnectionPath, t: Translate): string {
  if (path === 'p2p') {
    return t('apimes.network.peer', 'P2P direct')
  }
  if (path === 'relay') {
    return relayLabel(t)
  }
  // APIMes never names Tailscale: a 100.64.x host may just sit behind carrier-grade NAT.
  if (isApimesForkActive()) {
    return t('apimes.connection.direct', 'Direct')
  }
  return path === 'tailscale'
    ? t('connection.connectionPathLabel.directTailscale', 'Direct · Tailscale')
    : t('connection.connectionPathLabel.directLan', 'Direct · LAN')
}

export function mobileConnectionPathAccessibilityLabel(
  path: MobileConnectionPath,
  t: Translate
): string {
  if (path === 'p2p') {
    return t('apimes.network.peer', 'P2P direct')
  }
  if (path === 'relay') {
    return relayLabel(t)
  }
  if (isApimesForkActive()) {
    return t('apimes.connection.direct', 'Direct')
  }
  return path === 'tailscale'
    ? t('connection.connectionPathLabel.directViaTailscale', 'Direct via Tailscale')
    : t('connection.connectionPathLabel.directViaLan', 'Direct via LAN')
}
