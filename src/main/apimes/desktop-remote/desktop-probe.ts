import type { DesktopControl } from './desktop-control'
import { openSealedFrame } from '../../../shared/remote-runtime/remote-runtime-sealed-frame'
import type { PairedE2EEClientHandshake } from '../../../shared/remote-runtime/e2ee/paired-e2ee-client-handshake'
import { randomUUID } from 'node:crypto'
import type { PeerSocket } from '../../../shared/apimes/p2p/peer-socket'
import type { ProbeResult } from '../../../shared/apimes/desktop-remote'
import { answerPeer } from '../../host/electron-peer-session'

import { measureTransfer, PROBE_CHUNK_BYTES as chunk } from './probe-transfer'
type Send = (message: string) => void

// The relay reserves the last credit for interactive traffic, even during a burst.
export function serveProbe(signal: AbortSignal, congested: () => boolean) {
  let peer: PeerSocket | undefined
  let timer: NodeJS.Timeout | undefined
  const close = () => {
    clearTimeout(timer)
    peer?.close()
    peer = undefined
  }
  signal.addEventListener('abort', close, { once: true })
  return (msg: { id: string; offer?: string; large?: boolean; stop?: boolean }, reply: Send) => {
    if (typeof msg.id !== 'string' || msg.id.length > 64) {
      return
    }
    const send = (value: string) => {
      if (!signal.aborted) {
        reply(`${msg.id}:${congested() ? 'busy' : value}`)
      }
    }
    if (msg.stop) {
      close()
      return
    }
    if (msg.offer === undefined) {
      send(msg.large ? 'x'.repeat(chunk) : 'x')
      return
    }
    if (peer || congested()) {
      send('busy')
      return
    }
    if (typeof msg.offer !== 'string' || !msg.offer || msg.offer.length > 65536) {
      send('')
      return
    }
    timer = setTimeout(close, 25000)
    void answerPeer(msg.offer, (s) => {
      peer = s
      s.onclose = () => {
        if (peer === s) {
          clearTimeout(timer)
          peer = undefined
        }
      }
      s.onmessage = ({ data }) => {
        if (data === 'ping' || data === 'read') {
          s.send(data === 'ping' ? 'x' : 'x'.repeat(chunk))
        }
      }
    })
      .then(send)
      .catch(() => send(''))
  }
}

export function probeClient(send: Send) {
  let receive: ((value: string) => void) | undefined
  return {
    receive(value: string) {
      receive?.(value)
    },
    async run(route: 'peer' | 'relay', signal: AbortSignal): Promise<ProbeResult> {
      let peer: PeerSocket | undefined
      const id = randomUUID()
      // Signaling and SCTP both deliver replies in order. Ignore late replies from older runs.
      const pending: { resolve: (value: string) => void; reject: (reason: Error) => void }[] = []
      const reply = (value: string) => pending.shift()?.resolve(value)
      receive = (value) => {
        if (value.startsWith(`${id}:`)) {
          reply(value.slice(id.length + 1))
        }
      }
      const request = (write: () => void) =>
        new Promise<string>((resolve, reject) => {
          signal.throwIfAborted()
          pending.push({ resolve, reject })
          write()
        })
      const signalPeer = (params: object) =>
        send(JSON.stringify({ method: 'probe', id, ...params }))
      let busy = false
      const cancelled = new Promise<never>((_, reject) =>
        signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true })
      )
      try {
        signal.throwIfAborted()
        if (route === 'peer') {
          await Promise.race([
            cancelled,
            new Promise<void>((resolve, reject) => {
              void answerPeer(
                '',
                (s) => {
                  peer = s
                  s.onopen = resolve
                  s.onmessage = (event) => reply(String(event.data))
                  s.onclose = () => reject(new Error('closed'))
                },
                undefined,
                async (offer) => {
                  let answer: string
                  try {
                    answer = await Promise.race([request(() => signalPeer({ offer })), cancelled])
                  } catch (error) {
                    busy = error instanceof Error && error.message === 'busy'
                    throw error
                  }
                  if (answer === 'busy') {
                    busy = true
                    throw new Error('busy')
                  }
                  if (!answer) {
                    throw new Error('unavailable')
                  }
                  return answer
                }
              ).catch(reject)
            })
          ])
        }
        const socket = peer
        const closed = new Promise<never>((_, reject) => {
          if (socket) {
            socket.onclose = () => reject(new Error('closed'))
          }
        })
        const read = async (large: boolean) => {
          const value = await request(() => {
            if (socket) {
              socket.send(large ? 'read' : 'ping')
            } else {
              signalPeer({ large })
            }
          })
          if (value === 'busy') {
            throw new Error('busy')
          }
          if (value.length !== (large ? chunk : 1)) {
            throw new Error('size')
          }
        }
        return await Promise.race([measureTransfer(route, read, signal), cancelled, closed])
      } catch (error) {
        if (busy || (error instanceof Error && error.message === 'busy')) {
          return 'busy'
        }
        throw error
      } finally {
        receive = undefined
        for (const waiter of pending.splice(0)) {
          waiter.reject(new Error('closed'))
        }
        if (peer) {
          peer.close()
          try {
            signalPeer({ stop: true })
          } catch {
            // The peer closes independently and the host also has a lifetime limit.
          }
        }
      }
    }
  }
}

export type RunProbe = ReturnType<typeof probeClient>['run']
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
  })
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
