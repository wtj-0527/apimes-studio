import type { ShareDirectDial } from '#shared/apimes/link-path/share-path-client'
import { withoutVirtualCandidates } from '#shared/apimes/p2p/direct-candidates'
import type { PeerSocket } from '#shared/apimes/p2p/peer-socket'
import { hardwareAddresses } from '../apimes/p2p/hardware-addresses'
import { answerPeer } from './electron-peer-session'

const OPEN_MS = 20_000

export async function answerSharePeer(offer: string, attach: (socket: PeerSocket) => void) {
  const answer = await answerPeer(
    withoutVirtualCandidates(offer),
    attach,
    undefined,
    undefined,
    true,
    undefined,
    hardwareAddresses
  )
  return withoutVirtualCandidates(answer, await hardwareAddresses())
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
      async (offer) => negotiate(withoutVirtualCandidates(offer, await hardwareAddresses())),
      true,
      onLan,
      hardwareAddresses
    ).catch(reject)
  })
  if (signal.aborted) {
    stop()
  }
  return opened
}
