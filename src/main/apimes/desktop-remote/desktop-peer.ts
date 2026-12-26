import { answerPeer } from '../../host/electron-peer-session'
import type { PeerSocket } from '../../../shared/apimes/p2p/peer-socket'
import type { DesktopControl } from './desktop-control'
import type { DesktopStats } from './desktop-stats'

export async function dialPeer(
  control: DesktopControl,
  stats: ReturnType<DesktopStats['dial']>,
  request: (method: string, offer: string) => Promise<unknown>
) {
  if (control.live()) {
    stats.startPeer()
  }
  let failure: 'other' | 'unsupported' | 'busy' | 'connect_timeout' = 'other'
  let candidate: PeerSocket | undefined
  let abandoned = false
  let exchangePending: Promise<unknown> | undefined
  try {
    const socket = await new Promise<PeerSocket>((resolve, reject) => {
      const timer = setTimeout(() => {
        failure = 'connect_timeout'
        reject(new Error('peer timeout'))
      }, 12000)
      void answerPeer(
        '',
        (s) => {
          if (abandoned) {
            return s.close()
          }
          candidate = s
          control.bindPeer(s)
          s.onopen = () => {
            clearTimeout(timer)
            resolve(s)
          }
          s.onclose = () => {
            clearTimeout(timer)
            reject(new Error('peer closed'))
          }
        },
        stats.channel,
        async (offer) => {
          if (abandoned) {
            throw new Error('timeout')
          }
          exchangePending = request('peer', offer)
          const answer = await exchangePending
          if (typeof answer !== 'string') {
            const code =
              answer && typeof answer === 'object' && 'error' in answer ? answer.error : undefined
            if (code === 'busy' || code === 'unsupported') {
              failure = code
            }
            throw new Error('peer refused')
          }
          return answer
        },
        control.continuity
      ).catch(reject)
    })
    return { socket }
  } catch {
    if (control.live()) {
      stats.peerFailed(failure)
    }
    abandoned = true
    candidate?.close()
    await exchangePending?.catch(() => {})
    return null
  }
}
