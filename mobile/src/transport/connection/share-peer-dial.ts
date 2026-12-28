import { AppState } from 'react-native'
import type { DesktopRoute } from '../../../../src/shared/apimes/desktop-remote'
import { setLinkPlatform } from '../../../../src/shared/apimes/link-path/link-bytes'
import { DirectPlaces } from '../../../../src/shared/apimes/link-path/direct-places'
import type { ShareDirect } from '../../../../src/shared/apimes/link-path/share-path-client'
import { withoutVirtualCandidates } from '../../../../src/shared/apimes/p2p/direct-candidates'
import { isVpnOn } from '../../../modules/apimes-vpn-state/src'
import { MOBILE_PAIRED_E2EE_PRIMITIVES } from '../encryption/mobile-paired-e2ee-primitives'
import { openPeerChannel } from './peer-channels'
import { loadRoutes, onRoutesChanged, routeSettings } from './route-settings'

setLinkPlatform(MOBILE_PAIRED_E2EE_PRIMITIVES)

const places = new DirectPlaces(2)
const OPEN_MS = 20_000
const dial: ShareDirect['dial'] = (negotiate, signal, onLan) =>
  new Promise((resolve, reject) => {
    // Its addresses were gathered between these two looks.
    const before = isVpnOn()
    const socket = openPeerChannel(
      (offer) => negotiate(withoutVirtualCandidates(offer, before || isVpnOn() ? 'none' : 'all')),
      onLan
    )
    const stop = () => socket.close()
    const late = setTimeout(stop, OPEN_MS)
    signal.addEventListener('abort', stop)
    socket.on('close', () => {
      clearTimeout(late)
      signal.removeEventListener('abort', stop)
      reject(new Error('closed'))
    })
    socket.onopen = () => {
      clearTimeout(late)
      resolve(socket)
    }
    if (signal.aborted) {
      stop()
    }
  })

/** Reaches a shared agent's host without the relay, while the app is open and P2P is allowed here. */
export function sharePeerDirect(onRoute: (route: DesktopRoute | undefined) => void): ShareDirect {
  void loadRoutes()
  return {
    dial,
    places,
    onRoute,
    allowed: () => AppState.currentState === 'active' && routeSettings()?.p2p === true,
    onAllowed: (listener) => {
      const state = AppState.addEventListener('change', listener)
      const stopRoutes = onRoutesChanged(listener)
      return () => {
        state.remove()
        stopRoutes()
      }
    }
  }
}
