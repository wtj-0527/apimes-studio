// Direct channels between two ends in one process, in WebRTC's place: ordered frames, and a cut that
// both ends see or neither does.
import type { ShareDirectDial } from '#shared/apimes/link-path/share-path-client'
import { PeerSocket } from '#shared/apimes/p2p/peer-socket'
import {
  setP2pDiagnosticsPortLoader,
  type P2pDiagnosticsPort
} from '../../../apimes/p2p/p2p-diagnostics-port'

type Channel = { ends: PeerSocket[]; frames: string[]; silent: boolean }

export function directChannels() {
  const channels: Channel[] = []
  const waiting = new Map<string, { channel: Channel; near: PeerSocket }>()
  const state = { refused: false, offers: 0 }
  const end = (channel: Channel, other: () => PeerSocket | undefined) =>
    new PeerSocket({
      encode: (bytes) => Buffer.from(bytes).toString('base64'),
      decode: (data) => Buffer.from(data, 'base64'),
      write: (frame) => {
        channel.frames.push(frame)
        if (!channel.silent) {
          setImmediate(() => {
            other()?.receive(frame)
            const here = channel.ends.find((socket) => socket !== other())
            here?.receive(`ack:${frame.length}`)
          })
        }
      },
      dispose: () => {
        if (!channel.silent) {
          setImmediate(() => other()?.close())
        }
      }
    })
  const share: P2pDiagnosticsPort['share'] = {
    answer: async (offer, attach) => {
      state.offers++
      const held = waiting.get(offer)
      if (!held || state.refused) {
        throw new Error('no route')
      }
      const far = end(held.channel, () => held.near)
      held.channel.ends.push(far)
      attach(far)
      return `answer to ${offer}`
    },
    dial: async () => {
      throw new Error('this end only answers')
    }
  }
  const dial: ShareDirectDial = async (negotiate, signal) => {
    const offer = `offer ${channels.length}`
    const channel: Channel = { ends: [], frames: [], silent: false }
    const near = end(channel, () => channel.ends[1])
    channel.ends.push(near)
    signal.addEventListener('abort', () => near.close(), { once: true })
    waiting.set(offer, { channel, near })
    await negotiate(offer)
    channels.push(channel)
    channel.ends[1]!.receive('ready')
    near.receive('ready')
    return near
  }
  setP2pDiagnosticsPortLoader(async () => ({
    share,
    open: async () => ({ ok: false, reason: 'desktop-unsupported' }),
    close: () => {}
  }))
  return {
    dial,
    channels,
    state,
    open: () =>
      channels.filter(({ ends }) => ends.some((socket) => socket.readyState === 1)).length,
    /** Ends every channel, as a network change does. */
    cut: () => channels.forEach(({ ends }) => ends.forEach((socket) => socket.close()))
  }
}
