import { dialProbe } from './desktop-probe'
import { probeClient } from './speed-probe'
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
  // Answers carry no id, so one that is overdue keeps its place until it arrives.
  let overdue = false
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
  }, dialProbe)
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
        if (overdue) {
          overdue = false
          pending = undefined
        }
      }
    } catch {
      control.refreshRelay()
    }
  }
  return {
    close,
    async request(method: string, offerSdp?: string) {
      if (pending) {
        if (overdue && !control.carrying()) {
          control.refreshRelay()
        }
        throw new Error('busy')
      }
      const waiting = (pending = Promise.withResolvers<unknown>())
      const timer = setTimeout(() => {
        // Only a try for a better route failed; without the relay this link would end.
        if (control.leased && control.carrying() && !control.outlivesRelay) {
          overdue = true
          waiting.reject(new Error('timeout'))
        } else {
          control.refreshRelay()
        }
      }, 12000)
      try {
        send(JSON.stringify({ method, offerSdp }))
        return await waiting.promise
      } finally {
        clearTimeout(timer)
        if (!overdue) {
          pending = undefined
        }
      }
    }
  }
}
