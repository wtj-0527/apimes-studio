import { RELAY_CLOSE_CODE } from '@apimes-cloud/relay-contract/close-codes'
import type WebSocket from 'ws'
import type { RelayTokenClaims } from '../authentication/relay-token-verifier.js'
import { closeRelayWebSocket } from './relay-websocket-close.js'

/** What a computer and its phones are told when the relay ends their session. */
export type HostSessionClose = {
  phone: [code: number, reason: string]
  control: [code: number, reason: string]
  sendDrainFirst?: boolean
}

const SIGNED_OUT: HostSessionClose = {
  phone: [RELAY_CLOSE_CODE.PEER_DROPPED, 'host signed out'],
  control: [RELAY_CLOSE_CODE.BAD_OUTER_CREDENTIAL, 'account session ended']
}

export const DRAINED: HostSessionClose = {
  phone: [RELAY_CLOSE_CODE.DRAINING, 'relay draining'],
  control: [RELAY_CLOSE_CODE.DRAINING, 'resolve configured director']
}

// Release before telling host to redial or it meets row_busy; 3s covers Asia control+phone serial releases (~1s each, c34/c35), then close anyway.
const DRAIN_RELEASE_BEFORE_CLOSE_MS = 3_000

type Session = { state: string; identity: RelayTokenClaims }

/** The connected computers, how many have a token naming its account session, and those sessions. */
export type ConnectedAccounts = { computers: number; named: number; sessionIds: string[] }

export function connectedAccounts(sessions: Iterable<Session>): ConnectedAccounts {
  const ids = new Set<string>()
  let computers = 0
  let named = 0
  for (const { state, identity } of sessions) {
    if (state === 'closed') {
      continue
    }
    computers++
    if (identity.sid) {
      named++
      ids.add(identity.sid)
    }
  }
  return { computers, named, sessionIds: [...ids] }
}

/** Picks the computers whose current token names one of these account sessions. */
export function signedOut(ended: ReadonlySet<string>): (session: Session) => HostSessionClose | null {
  return ({ identity }) => (identity.sid && ended.has(identity.sid) ? SIGNED_OUT : null)
}

/** Ends the computers `decide` answers for. Returns how many. */
export function endDecidedSessions<S extends Session>(
  sessions: Iterable<S>,
  decide: (session: S) => HostSessionClose | null,
  end: (session: S, how: HostSessionClose) => void
): number {
  let closed = 0
  for (const session of [...sessions]) {
    const how = session.state === 'closed' ? null : decide(session)
    if (how) {
      end(session, how)
      closed++
    }
  }
  return closed
}

/** Closes a computer's control socket once its leases are released, or the wait runs out. */
export function closeControlAfter(
  releases: readonly Promise<void>[],
  socket: WebSocket,
  how: HostSessionClose,
  now: () => number,
  onSlow: (waitedMs: number) => void
): void {
  const close = (): void => {
    if (how.sendDrainFirst && socket.readyState === socket.OPEN) {
      socket.send(JSON.stringify({ type: 'drain', graceMs: 0, recovery: 'resolve-director' }))
    }
    closeRelayWebSocket(socket, ...how.control)
  }
  if (releases.length === 0) {
    close()
    return
  }
  // Release before close triggers redial; queued splice releases land first too. Bound the wait so stuck releases still close.
  const startedAt = now()
  void settledWithin(Promise.all(releases), DRAIN_RELEASE_BEFORE_CLOSE_MS).then((settled) => {
    if (!settled) {
      onSlow(now() - startedAt)
    }
    close()
  })
}

// Whether `work` settled within `ms`; never rejects, and unref'd so it never holds exit.
async function settledWithin(work: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const elapsed = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), ms)
    timer.unref?.()
  })
  const settled = await Promise.race([work.then(settledTrue, settledTrue), elapsed])
  clearTimeout(timer)
  return settled
}

function settledTrue(): true {
  return true
}
