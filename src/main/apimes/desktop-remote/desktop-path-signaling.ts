import { probeClient } from './desktop-probe'
import type { DesktopControl } from './desktop-control'
import type { authenticate } from './desktop-authenticate'
import type { PeerSocket } from '../../../shared/apimes/p2p/peer-socket'

export function pathSignaling(
  control: DesktopControl,
  socket: PeerSocket,
  handshake: Awaited<ReturnType<typeof authenticate>>
) {
  const { channel } = handshake
  let pending: ReturnType<typeof Promise.withResolvers<unknown>> | undefined
  const lifetime = new AbortController()
  const send = (raw: string) => {
    if (lifetime.signal.aborted || !control.online || !control.paired) {
      throw new Error('signaling')
    }
    socket.send(channel.sealText(raw))
  }
  const probe = probeClient((value) => {
    if (pending || control.probeBusy()) {
      throw new Error('busy')
    }
    send(value)
  })
  control.probe = (route, signal) => probe.run(route, AbortSignal.any([signal, lifetime.signal]))
  const close = () => {
    lifetime.abort()
    pending?.reject(new Error('signaling_closed'))
    control.signal.removeEventListener('abort', close)
  }
  control.signal.addEventListener('abort', close, { once: true })
  socket.onmessage = ({ data }) => {
    if (lifetime.signal.aborted) {
      return
    }
    try {
      const raw = typeof data === 'string' && channel.openText(data)
      if (!raw) {
        throw new Error('invalid_signal')
      }
      if (/^[0-9a-f-]{36}:/.test(raw)) {
        probe.receive(raw)
      } else if (pending) {
        pending.resolve(JSON.parse(raw))
      }
    } catch {
      control.refreshRelay()
    }
  }
  return {
    close,
    async request(method: string, offerSdp?: string) {
      if (pending) {
        throw new Error('busy')
      }
      pending = Promise.withResolvers<unknown>()
      const timer = setTimeout(() => control.refreshRelay(), 12000)
      try {
        send(JSON.stringify({ method, offerSdp }))
        return await pending.promise
      } finally {
        clearTimeout(timer)
        pending = undefined
      }
    }
  }
}
