import type { ListedComputer } from '../../../../src/shared/connector-computer-contract'
import type { RpcClientContextValue } from '../../transport/connection/rpc-client-context-contract'
import { refusalOf } from './computers-service'
import type { OpenResult, PhoneComputers } from './phone-computers'

// Past this, the computer's own page says what is wrong.
const ANSWER_WAIT_MS = 8_000

export type HostConnections = Pick<
  RpcClientContextValue,
  | 'acquire'
  | 'release'
  | 'getState'
  | 'isPairingRejected'
  | 'getRelayHostReachability'
  | 'subscribeHostState'
  | 'refreshHostClient'
>

/** Whether the computer said it no longer takes this phone's pairing. */
export function isPairingRefused(
  connections: Pick<HostConnections, 'getState' | 'isPairingRejected' | 'getRelayHostReachability'>,
  hostId: string
): boolean {
  const state = connections.getState(hostId)
  return (
    state === 'auth-failed' ||
    (state !== 'connected' &&
      (connections.isPairingRejected(hostId) ||
        connections.getRelayHostReachability(hostId) === 'credential-refused'))
  )
}

/** Connects to a computer opened before, and waits until it takes or refuses this phone. */
async function hasRefused(
  connections: HostConnections,
  hostId: string,
  signal: AbortSignal
): Promise<boolean> {
  const answered = () =>
    connections.getState(hostId) === 'connected' || isPairingRefused(connections, hostId)
  const acquisition = {}
  connections.acquire(hostId, acquisition)
  try {
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer)
        stop()
        signal.removeEventListener('abort', done)
        resolve()
      }
      const timer = setTimeout(done, ANSWER_WAIT_MS)
      const stop = connections.subscribeHostState(hostId, () => answered() && done())
      signal.addEventListener('abort', done)
      if (signal.aborted || answered()) {
        done()
      }
    })
    return isPairingRefused(connections, hostId)
  } finally {
    connections.release(hostId, acquisition)
  }
}

/** Opens one of the account's computers: the one this phone has, or by asking the computer. One that
 *  turned phones off, or signed out, since then asks its person again. */
export async function openListedComputer(
  computer: ListedComputer,
  {
    computers,
    connections,
    signal,
    onAsked
  }: {
    computers: Pick<PhoneComputers, 'known' | 'open'>
    connections: HostConnections
    signal: AbortSignal
    onAsked: (digits: string) => void
  }
): Promise<OpenResult> {
  const known = await computers.known(computer)
  // A computer paired by code opens even while the list says it can't be opened by sign-in.
  if (
    known &&
    !(known.bySignIn && computer.online && (await hasRefused(connections, known.hostId, signal)))
  ) {
    return signal.aborted ? { status: 'cancelled' } : { status: 'opened', hostId: known.hostId }
  }
  if (computer.unavailable) {
    return { status: refusalOf(computer.unavailable) }
  }
  if (!computer.online) {
    return { status: 'offline' }
  }
  const result = await computers.open(computer, signal, onAsked, known !== null)
  if (known && result.status === 'opened') {
    // The connection at hand still has the old pairing.
    connections.refreshHostClient(result.hostId)
  }
  return result
}
