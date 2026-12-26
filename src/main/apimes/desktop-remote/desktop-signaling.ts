import type { PeerSocket } from '../../../shared/apimes/p2p/peer-socket'
import { E2EEChannel, type E2EEChannelOptions } from '../../runtime/rpc/mobile/e2ee/e2ee-channel'
import type { DesktopControl } from './desktop-control'

export function serveSignaling(
  control: DesktopControl,
  socket: PeerSocket,
  options: Omit<E2EEChannelOptions, 'onReady' | 'onError'>,
  ready: (replacement: boolean) => void,
  message: Parameters<E2EEChannel['onMessage']>[0]
) {
  let pending: E2EEChannel | undefined
  let activeHello: string | undefined
  let lastAttempt: string | undefined
  let pair = control.pairEpoch
  let attempts: number[] = []
  const discard = () => {
    pending?.destroy()
    pending = undefined
  }
  function candidateFrame(data: string | Uint8Array) {
    const candidate = pending
    try {
      candidate?.handleRawMessage(data)
    } catch (error) {
      if (candidate && candidate === pending) {
        discard()
      } else {
        throw error
      }
    }
  }
  function create(hello?: string): E2EEChannel {
    const channel = new E2EEChannel(socket, {
      ...options,
      onReady: () => {
        const replacement = channel === pending
        if (replacement) {
          pending = undefined
          active.destroy()
          active = channel
          activeHello = hello
        }
        ready(replacement)
      },
      onError: () => {
        if (channel === pending) {
          discard()
        } else if (channel === active) {
          if (control.independent && control.continuity) {
            control.refreshRelay()
          } else {
            control.stopWith('signal_error')
          }
        }
      }
    })
    channel.onMessage(message)
    return channel
  }
  let active = create()
  control.onRelayLost = () => {
    discard()
    lastAttempt = undefined
  }
  control.signal.addEventListener(
    'abort',
    () => {
      discard()
      active.destroy()
    },
    { once: true }
  )
  socket.onmessage = ({ data }) => {
    if (typeof data === 'string' && data.startsWith('{')) {
      if (!activeHello) {
        activeHello = data
      } else {
        if (
          !control.mayOpen() ||
          data.length > 8192 ||
          data === activeHello ||
          data === lastAttempt ||
          (!control.continuity && control.route !== 'direct' && control.route !== 'peer')
        ) {
          return
        }
        const now = performance.now()
        attempts = attempts.filter((time) => now - time < 10000)
        if (pair === control.pairEpoch && attempts.length >= 3) {
          return
        }
        if (pair !== control.pairEpoch) {
          discard()
          attempts = []
          pair = control.pairEpoch
        }
        discard()
        attempts.push(now)
        lastAttempt = data
        pending = create(data)
        candidateFrame(data)
        return
      }
    }
    // Keep old probes on their authenticated channel while the new device proves identity.
    active.handleRawMessage(data, pending ? () => candidateFrame(data) : undefined)
  }
}
