import type { DesktopControl } from './desktop-control'
import { openSealedFrame } from '../../../shared/remote-runtime/remote-runtime-sealed-frame'
import type { PairedE2EEClientHandshake } from '../../../shared/remote-runtime/e2ee/paired-e2ee-client-handshake'
import { randomUUID } from 'node:crypto'
import type { PeerSocket } from '../../../shared/apimes/p2p/peer-socket'
import type { ProbeResult } from '../../../shared/apimes/desktop-remote'
import { answerPeer } from '../../host/electron-peer-session'

const chunk = 32768
const count = 16
type Send = (message: string) => void

// The authenticated signaling lane carries only small, sequential, low-priority reads.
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
      if (!signal.aborted && !congested()) {
        reply(`${msg.id}:${value}`)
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
    if (peer || typeof msg.offer !== 'string' || !msg.offer || msg.offer.length > 65536) {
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
      const request = (params: object) =>
        new Promise<string>((resolve) => {
          signal.throwIfAborted()
          receive = (value) => {
            if (value.startsWith(`${id}:`)) {
              resolve(value.slice(id.length + 1))
            }
          }
          send(JSON.stringify({ method: 'probe', id, ...params }))
        })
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
                  s.onclose = () => reject(new Error('closed'))
                },
                undefined,
                async (offer) => {
                  const answer = await request({ offer })
                  if (!answer) {
                    throw new Error('unavailable')
                  }
                  return answer
                }
              ).catch(reject)
            })
          ])
        }
        const read = async (large: boolean) => {
          signal.throwIfAborted()
          const socket = peer
          const result = await Promise.race([
            cancelled,
            socket
              ? new Promise<string>((resolve, reject) => {
                  socket.onmessage = (e) => resolve(String(e.data))
                  socket.onclose = () => reject(new Error('closed'))
                  socket.send(large ? 'read' : 'ping')
                })
              : request({ large })
          ])
          if (result.length !== (large ? chunk : 1)) {
            throw new Error('size')
          }
        }
        const samples: number[] = []
        for (let i = 0; i < 5; i++) {
          const start = performance.now()
          await read(false)
          samples.push(performance.now() - start)
        }
        const start = performance.now()
        for (let i = 0; i < count; i++) {
          await read(true)
        }
        return {
          ms: Math.round(samples.sort((a, b) => a - b)[2]!),
          mbps: (chunk * count * 8) / 1000 / (performance.now() - start)
        }
      } finally {
        receive = undefined
        if (peer) {
          peer.close()
          send(JSON.stringify({ method: 'probe', id, stop: true }))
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
    if (!control.live() || control.congested()) {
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
