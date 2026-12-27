import type { DesktopRoute } from '../../../shared/apimes/desktop-remote'
import type { PeerSocket } from '../../../shared/apimes/p2p/peer-socket'
import type { MobileSocketWiring } from '../../runtime/rpc/mobile/mobile-socket-wiring'
import type { DesktopControl } from './desktop-control'

/** Hands a data socket to the runtime for as long as the link may carry data. */
export function attachHostSocket(
  control: DesktopControl,
  wiring: MobileSocketWiring,
  socket: PeerSocket,
  route: DesktopRoute,
  session: { selected: () => DesktopRoute | undefined; ready: () => void }
) {
  const { live, close } = control
  const deviceId = `desktop:${control.grant.grantId}`
  if (!live()) {
    return socket.close()
  }
  const detach = wiring.attachTransport(
    {
      onMessage(handler) {
        socket.onmessage = ({ data: message }) => {
          if (live()) {
            handler(message, () => {}, socket)
          } else {
            close()
          }
        }
      },
      onConnectionClose(handler) {
        socket.onclose = () => {
          detach()
          handler(deviceId, socket, false)
          if (!control.continuity && route === 'peer' && session.selected() === 'peer') {
            close()
          }
        }
      },
      setClientId() {
        if (!control.continuity) {
          session.ready()
        }
      },
      terminateClientConnections(id) {
        if (id !== deviceId) {
          return 0
        }
        close()
        return 1
      }
    },
    () => ({ transport: 'direct', offComputer: true, peerDeviceId: deviceId })
  )
}
