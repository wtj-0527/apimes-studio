import { randomBytes } from 'node:crypto'
import type { WebSocket } from 'ws'
import { MinuteCounter } from './desktop-admission.js'
import { binding, type DesktopLease } from './desktop-auth.js'
import type { DesktopLog, EndReason, Side } from './desktop-log.js'
import { DeviceLimit } from './desktop-report.js'

// Both ends share this count, so they cannot keep replacing each other.
const REPLACEMENTS_PER_MINUTE = 6

export type Endpoint = {
  correlated: boolean
  ws: WebSocket
  id: DesktopLease
  until: number
  // Position among all connections this relay has accepted.
  order: number
  // When the relay accepted it.
  since: number
}
export type Pair = { id: DesktopLease; link: string; host?: Endpoint; device?: Endpoint }

// Without `by`, the relay ended both connections itself.
type Cause = { reason: EndReason; by?: Side; received?: number; status?: number | null }

export function desktopPairs(
  sessions: number,
  accountLinks: () => number,
  log: DesktopLog,
  closed: (grantId: string) => void
) {
  const live = new Map<string, Pair>()
  const replacements = new MinuteCounter()
  const owns = (pair: Pair) => live.get(pair.id.grantId) === pair
  function cut(pair: Pair, code: number, { reason, by, received, status }: Cause) {
    if (!owns(pair)) {
      return
    }
    live.delete(pair.id.grantId)
    closed(pair.id.grantId)
    for (const end of [pair.host, pair.device]) {
      if (end) {
        end.until = 0
        const { side } = end.id
        const origin = side === by
        // 4003 tells a client not to connect again at once.
        const quiet = (origin && reason === 'replaced') || (code === 4006 && !end.correlated)
        const sent = quiet ? 4003 : code
        end.ws.close(sent, 'desktop closed')
        log.ended(
          {
            stage: 'linked',
            link: pair.link,
            side,
            first: by ?? 'relay',
            code: (origin && received) || sent,
            reason: by && !origin ? 'peer_ended' : reason,
            status: origin ? status : undefined,
            durationMs: Math.round(performance.now() - end.since),
            resumable: end.correlated
          },
          pair.id.grantId
        )
        setTimeout(() => end.ws.terminate(), 500).unref()
      }
    }
  }
  // Finds or creates the pair for an end that passed every check, and leaves its side free.
  function claim(id: DesktopLease, order: number) {
    const current = live.get(id.grantId)
    if (current) {
      if (binding(current.id) !== binding(id)) {
        throw new Error('wrong pair')
      }
      const old = current[id.side]
      if (!old) {
        return current
      }
      // Checks can finish out of order, and the latest connection is the one in use.
      if (order < old.order || replacements.get(id.grantId) >= REPLACEMENTS_PER_MINUTE) {
        throw new Error('busy')
      }
      replacements.add(id.grantId)
      // The other end starts over too, because its frames may have been lost on the old connection.
      cut(current, 4001, { reason: 'replaced', by: id.side })
    } else {
      const others = [...live.values()]
      if (others.filter((p) => p.id.sub === id.sub).length >= accountLinks()) {
        throw new DeviceLimit()
      }
      if (others.length >= sessions || others.some((p) => p.id.hostId === id.hostId)) {
        throw new Error('busy')
      }
    }
    const pair: Pair = { id, link: randomBytes(4).toString('hex') }
    live.set(id.grantId, pair)
    return pair
  }
  return { live, owns, cut, claim }
}
