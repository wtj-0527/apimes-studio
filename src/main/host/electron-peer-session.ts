import { CHANNEL_STATS, watchChannel } from '../apimes/p2p/channel-stats'
import type { Attempt } from '../apimes/p2p/phone-stats'
import { session } from 'electron'
import { openHiddenHelperWindow } from '../browser/hidden-helper-window'
import { PeerSocket } from '../../shared/apimes/p2p/peer-socket'
import { sessionPage } from '../../shared/apimes/p2p/session-page'

export async function answerPeer(
  offer: string,
  attach: (socket: PeerSocket) => void,
  attempt?: Attempt,
  receiveOffer?: (sdp: string) => Promise<string>,
  resilient = false,
  onLan?: (lan: boolean) => void,
  /** Where the caller sends only addresses on real hardware: which those are. */
  own?: () => Promise<ReadonlySet<string>>
) {
  const win = openHiddenHelperWindow(session.fromPartition('apimes-peer'))
  const run = (script: string) => win.webContents.executeJavaScript(script)
  const socket = new PeerSocket({
    encode: (bytes) => Buffer.from(bytes).toString('base64'),
    decode: (data) => Buffer.from(data, 'base64'),
    write: (frame) => {
      void run(`writePeer(${JSON.stringify(frame)})`).catch(lost)
    },
    dispose: () => {
      attempt?.end()
      if (!win.isDestroyed()) {
        win.destroy()
      }
    }
  })
  const lost = () => {
    attempt?.end('lost')
    socket.close()
  }
  win.once('closed', () => socket.close())
  win.webContents.once('render-process-gone', lost)
  async function pump() {
    while (socket.readyState !== 3) {
      const batch: (string | { lan: boolean })[] | null = await run('readPeer()')
      if (!batch) {
        return socket.close()
      }
      for (const frame of batch) {
        if (typeof frame === 'string') {
          socket.receive(frame)
        } else {
          onLan?.(frame.lan)
        }
      }
    }
  }
  try {
    attach(socket)
    await win.loadURL('about:blank')
    await run(CHANNEL_STATS + sessionPage(true, resilient, undefined, !!onLan))
    if (attempt) {
      watchChannel(run, 'session', attempt)
    }
    const answer: string = await run(
      `startPeer(${JSON.stringify(offer)},${own ? JSON.stringify([...(await own())]) : 'undefined'})`
    )
    attempt?.answered(offer, answer)
    if (receiveOffer) {
      const remote = await receiveOffer(answer)
      await run(`answerPeer(${JSON.stringify(remote)})`)
    }
    void pump().catch(lost)
    return answer
  } catch (error) {
    socket.close()
    throw error
  }
}
