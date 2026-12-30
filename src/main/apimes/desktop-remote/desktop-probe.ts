import type { DesktopControl } from './desktop-control'
import { openSealedFrame } from '../../../shared/remote-runtime/remote-runtime-sealed-frame'
import type { PairedE2EEClientHandshake } from '../../../shared/remote-runtime/e2ee/paired-e2ee-client-handshake'
import type { PeerSocket } from '../../../shared/apimes/p2p/peer-socket'
import { answerPeer } from '../../host/electron-peer-session'
import { probeClient, type ProbeDial } from './speed-probe'

export const dialProbe: ProbeDial = (negotiate, signal) =>
  new Promise((resolve, reject) => {
    void answerPeer(
      '',
      (socket) => {
        const stop = () => socket.close()
        socket.onopen = () => resolve(socket)
        socket.on('close', () => {
          signal.removeEventListener('abort', stop)
          reject(new Error('closed'))
        })
        signal.addEventListener('abort', stop, { once: true })
      },
      undefined,
      negotiate
    ).catch(reject)
  })

export function bindSignaling(
  control: DesktopControl,
  result: {
    route: string
    signaling: PeerSocket
    signalHandshake: PairedE2EEClientHandshake
    supportsProbe: boolean
  },
  onBinary: (bytes: Uint8Array) => void
) {
  const { route } = result
  const probe = probeClient((value) => {
    if (!control.live()) {
      throw new Error('closed')
    }
    if (control.probeBusy()) {
      throw new Error('busy')
    }
    result.signaling.send(result.signalHandshake.channel.sealText(value))
  }, dialProbe)
  if (result.supportsProbe) {
    control.probe = probe.run
  }
  if (route === 'relay' || result.supportsProbe) {
    result.signaling.onmessage = (e) => {
      if (typeof e.data === 'string' && result.supportsProbe) {
        const value = result.signalHandshake.channel.openText(e.data)
        if (value) {
          probe.receive(value)
        }
        return
      }
      if (!control.live() || typeof e.data === 'string' || route !== 'relay') {
        return control.close()
      }
      const frame = openSealedFrame(result.signalHandshake, e.data)
      if (frame.kind !== 'binary') {
        return control.close()
      }
      onBinary(frame.bytes)
    }
  }
}
