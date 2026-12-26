import type { DesktopRoute } from '../../../shared/apimes/desktop-remote'
import { CarrierClosed, type Carrier } from './desktop-path-types'

type Link = { readyState: number; bufferedAmount: number; close: () => void }

// Only a link that is gone may cost its route. Any other error still ends the session.
export function socketCarrier(
  route: DesktopRoute,
  transcript: string,
  socket: Link,
  write: (value: string) => void,
  congested: () => boolean
): Carrier {
  // The relay shares its small queue with signaling. Elsewhere the path window limits the queue.
  const most = route === 'relay' ? 65536 : 262144
  return {
    route,
    transcript,
    send: (value) => {
      if (socket.readyState !== 1) {
        throw new CarrierClosed()
      }
      try {
        write(value)
      } catch (error) {
        throw socket.readyState === 1 ? error : new CarrierClosed()
      }
    },
    busy: () => socket.bufferedAmount > most || (route === 'relay' && congested()),
    close: () => socket.close()
  }
}
