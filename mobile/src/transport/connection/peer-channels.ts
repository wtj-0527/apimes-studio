// The direct channels open now; each is a WebRTC page that PeerSessions.tsx keeps mounted.
import { PeerSocket } from '../../../../src/shared/apimes/p2p/peer-socket'
import type { PeerChecks } from '../../diagnostics/p2p/peer-attempt-log'
import { randomV4Uuid } from '../../platform/random-v4-uuid'
import { decodeCanonicalBase64Bytes, encodeBase64Bytes } from '../encryption/base64-byte-codec'

export type PeerChannel = {
  id: string
  socket: PeerSocket
  negotiate: (offer: string, id: string) => Promise<string | null>
  onLan: (lan: boolean) => void
  onChecks?: (checks: PeerChecks) => void
  write?: (frame: string) => void
}
let channels: PeerChannel[] = []
const listeners = new Set<() => void>()
function publish(next: PeerChannel[]) {
  channels = next
  for (const notify of listeners) {
    notify()
  }
}
export function subscribePeerChannels(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
export const peerChannels = () => channels

export function openPeerChannel(
  negotiate: PeerChannel['negotiate'],
  onLan: PeerChannel['onLan'],
  onDisposed?: () => void,
  onChecks?: PeerChannel['onChecks']
): PeerSocket {
  const channel: PeerChannel = {
    id: randomV4Uuid(),
    negotiate,
    onLan,
    onChecks,
    socket: new PeerSocket({
      encode: encodeBase64Bytes,
      decode: decodeCanonicalBase64Bytes,
      write: (frame) => channel.write?.(frame),
      dispose: () => {
        onDisposed?.()
        publish(channels.filter((item) => item !== channel))
      }
    })
  }
  publish([...channels, channel])
  return channel.socket
}
