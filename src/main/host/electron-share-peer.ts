import type { ShareDirectDial } from '#shared/apimes/link-path/share-path-client'
import { withoutVirtualCandidates } from '#shared/apimes/p2p/direct-candidates'
import type { PeerSocket } from '#shared/apimes/p2p/peer-socket'
import { virtualAddresses } from '../apimes/p2p/virtual-addresses'
import { answerPeer } from './electron-peer-session'

const OPEN_MS = 20_000

export async function answerSharePeer(offer: string, attach: (socket: PeerSocket) => void) {
  const answer = await answerPeer(
    withoutVirtualCandidates(offer),
    attach,
    undefined,
    undefined,
    true
  )
  return withoutVirtualCandidates(answer, virtualAddresses())
}

export const dialSharePeer: ShareDirectDial = async (negotiate, signal, onLan) => {
  let peer: PeerSocket | undefined
  const stop = () => peer?.close()
  signal.addEventListener('abort', stop, { once: true })
  const opened = new Promise<PeerSocket>((resolve, reject) => {
    const late = setTimeout(stop, OPEN_MS)
    void answerPeer(
      '',
      (socket) => {
        peer = socket
        socket.onopen = () => {
          clearTimeout(late)
          resolve(socket)
        }
        socket.on('close', () => {
          clearTimeout(late)
          signal.removeEventListener('abort', stop)
          reject(new Error('closed'))
        })
      },
      undefined,
      (offer) => negotiate(withoutVirtualCandidates(offer, virtualAddresses())),
      true,
      onLan
    ).catch(reject)
  })
  if (signal.aborted) {
    stop()
  }
  return opened
}
