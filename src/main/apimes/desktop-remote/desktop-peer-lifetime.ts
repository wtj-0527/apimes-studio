import type { PeerSocket } from '../../../shared/apimes/p2p/peer-socket'
export function bindDesktopPeer(peer: PeerSocket, signal: AbortSignal, live: () => boolean) {
  if (!live()) {
    return peer.close()
  }
  const stop = () => peer.close()
  const release = () => {
    signal.removeEventListener('abort', stop)
    peer.off('close', release)
  }
  signal.addEventListener('abort', stop, { once: true })
  peer.on('close', release)
}
