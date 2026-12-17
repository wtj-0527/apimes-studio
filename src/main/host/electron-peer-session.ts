import { session } from 'electron'
import { openHiddenHelperWindow } from '../browser/hidden-helper-window'
import { PeerSocket } from '../../shared/apimes/p2p/peer-socket'
import { SESSION_PAGE } from '../../shared/apimes/p2p/session-page'

export async function answerPeer(offer: string, attach: (socket: PeerSocket) => void) {
  const win = openHiddenHelperWindow(session.fromPartition('apimes-peer'))
  const run = (script: string) => win.webContents.executeJavaScript(script)
  const socket = new PeerSocket({
    encode: (bytes) => Buffer.from(bytes).toString('base64'),
    decode: (data) => Buffer.from(data, 'base64'),
    write: (frame) => {
      void run(`writePeer(${JSON.stringify(frame)})`).catch(() => socket.close())
    },
    dispose: () => {
      if (!win.isDestroyed()) {
        win.destroy()
      }
    }
  })
  win.once('closed', () => socket.close())
  win.webContents.once('render-process-gone', () => socket.close())
  async function pump() {
    while (socket.readyState !== 3) {
      const batch: string[] | null = await run('readPeer()')
      if (!batch) {
        return socket.close()
      }
      for (const frame of batch) {
        socket.receive(frame)
      }
    }
  }
  try {
    attach(socket)
    await win.loadURL('about:blank')
    await run(SESSION_PAGE)
    const answer: string = await run(`startPeer(${JSON.stringify(offer)})`)
    void pump().catch(() => socket.close())
    return answer
  } catch (error) {
    socket.close()
    throw error
  }
}
