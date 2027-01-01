import { randomUUID } from 'node:crypto'
import type { PeerSocket } from '#shared/apimes/p2p/peer-socket'
import type { ProbeResult } from '#shared/apimes/desktop-remote'
import type { ShareDirectDial } from '#shared/apimes/link-path/share-path-client'
import { measureTransfer, PROBE_CHUNK_BYTES as chunk } from './probe-transfer'
type Send = (message: string) => void
export type ProbeRequest = { id: string; offer?: string; large?: boolean; stop?: boolean }
export type ProbeAnswer = (offer: string, attach: (socket: PeerSocket) => void) => Promise<string>
/** Opens a channel with an offer that `negotiate` answers, and closes it when the signal ends. */
export type ProbeDial = (
  negotiate: Parameters<ShareDirectDial>[0],
  signal: AbortSignal
) => Promise<PeerSocket>

// The relay reserves the last credit for interactive traffic, even during a burst.
export function serveProbe(
  signal: AbortSignal,
  congested: () => boolean,
  answer: ProbeAnswer,
  {
    filler = 'x'.repeat(chunk),
    reads = Infinity,
    pings = Infinity,
    /** Whether another test over the relay may start; each one has an id of its own. */
    admit = (): boolean => true,
    /** An answered channel closed, so nothing of its test is left. */
    ended = () => {}
  } = {}
) {
  const left = { read: reads, ping: pings }
  let peer: PeerSocket | undefined
  let timer: NodeJS.Timeout | undefined
  let admitted: string | undefined
  const close = () => {
    clearTimeout(timer)
    peer?.close()
    peer = undefined
  }
  signal.addEventListener('abort', close, { once: true })
  return (msg: ProbeRequest, reply: Send) => {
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
      if (msg.id !== admitted && !admit()) {
        reply(`${msg.id}:busy`)
        return
      }
      admitted = msg.id
      send(msg.large ? filler : 'x')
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
    let answered = false
    void answer(msg.offer, (s) => {
      if (signal.aborted) {
        throw new Error('closed')
      }
      peer = s
      s.onclose = () => {
        if (peer === s) {
          clearTimeout(timer)
          peer = undefined
          if (answered) {
            ended()
          }
        }
      }
      s.onmessage = ({ data }) => {
        if (data === 'ping' || data === 'read') {
          if (--left[data] < 0) {
            return s.close()
          }
          s.send(data === 'ping' ? 'x' : 'x'.repeat(chunk))
        }
      }
    })
      .then((value) => {
        send(value)
        answered = true
        if (!peer) {
          ended()
        }
      })
      .catch(() => send(''))
  }
}

export function probeClient(
  /** `last`: the word that a test is over, which must not wait for a quieter link. */
  send: (message: string, last?: boolean) => void,
  dial: ProbeDial,
  /** `counted`: the host limits this end's tests, so it is told when each one is over. */
  { relayLength = chunk, counted = false } = {}
) {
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
      const signalPeer = (params: object, last?: boolean) =>
        send(JSON.stringify({ method: 'probe', id, ...params }), last)
      let busy = false
      const cancelled = new Promise<never>((_, reject) =>
        signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true })
      )
      try {
        signal.throwIfAborted()
        if (route === 'peer') {
          const dialed = dial(async (offer) => {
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
          }, signal)
          peer = await Promise.race([cancelled, dialed])
          peer.onmessage = (event) => reply(String(event.data))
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
          if (value.length !== (large ? (socket ? chunk : relayLength) : 1)) {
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
        peer?.close()
        if (route === 'peer' || counted) {
          try {
            signalPeer({ stop: true }, true)
          } catch {
            // The peer closes independently and the host also has a lifetime limit.
          }
        }
      }
    }
  }
}

export type RunProbe = ReturnType<typeof probeClient>['run']
