import type { ListedComputer } from '../../../../src/shared/connector-computer-contract'
import type { RpcClientContextValue } from '../../transport/connection/rpc-client-context-contract'
import { refusalOf } from './computers-service'
import { isPairingRefused } from './pairing-refused'
import type { EarlierHost, OnAsked, OpenResult, PhoneComputers } from './phone-computers'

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

type Opener = Pick<PhoneComputers, 'known' | 'earlier' | 'keepApart' | 'open'>
/** Whether a computer is the one an old entry stands for; false too once the person leaves. */
export type AskSame = (name: string) => Promise<boolean>

/** The old host this computer goes on as, asking its person where only name and system match. */
async function earlierHost(
  computer: ListedComputer,
  computers: Opener,
  connections: HostConnections,
  signal: AbortSignal,
  askSame?: AskSame
): Promise<EarlierHost | null> {
  const earlier = await computers.earlier(
    computer,
    (hostId) => connections.getState(hostId) === 'connected'
  )
  if (!earlier?.unsure) {
    return earlier
  }
  const isSame = await askSame?.(earlier.name)
  if (isSame === false && !signal.aborted) {
    await computers.keepApart(computer, earlier.hostId)
  }
  return isSame ? earlier : null
}

/** Opens one of the account's computers: the one this phone has, or by asking the computer. One that
 *  turned phones off, or signed out, since then asks its person again. */
export async function openListedComputer(
  computer: ListedComputer,
  {
    computers,
    connections,
    signal,
    onAsked,
    askSame,
    refused = false
  }: {
    computers: Opener
    connections: HostConnections
    signal: AbortSignal
    onAsked: OnAsked
    askSame?: AskSame
    /** It was seen to refuse this phone, so it is asked without another look. */
    refused?: boolean
  }
): Promise<OpenResult> {
  const known = await computers.known(computer)
  // A computer paired by code opens even while the list says it can't be opened by sign-in.
  const asksAgain =
    known !== null &&
    (refused ||
      (computer.online &&
        (known.bySignIn
          ? await hasRefused(connections, known.hostId, signal)
          : isPairingRefused(connections, known.hostId))))
  if (known && !asksAgain) {
    return signal.aborted ? { status: 'cancelled' } : { status: 'opened', hostId: known.hostId }
  }
  if (computer.unavailable) {
    return { status: refusalOf(computer.unavailable) }
  }
  if (!computer.online) {
    return { status: 'offline' }
  }
  const earlier = known
    ? null
    : await earlierHost(computer, computers, connections, signal, askSame)
  const result = await computers.open(computer, signal, onAsked, known !== null, earlier)
  if ((known || earlier) && result.status === 'opened') {
    // The connection at hand still has the old pairing.
    connections.refreshHostClient(result.hostId)
  }
  return result
}

export type RefusedComputer = { name: string; publicKeyB64: string }

/** Asks a computer that refuses this phone to pair again. `unlisted`: no sign-in here can ask it, so it
 *  takes a scan or signing in. */
export async function openRefusedComputer(
  { publicKeyB64 }: RefusedComputer,
  {
    computers,
    ...rest
  }: {
    computers: Opener & Pick<PhoneComputers, 'find' | 'getState'>
    connections: HostConnections
    signal: AbortSignal
    onAsked: OnAsked
  }
): Promise<OpenResult | { status: 'unlisted' }> {
  const computer = await computers.find(publicKeyB64)
  if (!computer) {
    return { status: computers.getState().list === 'unreachable' ? 'unreachable' : 'unlisted' }
  }
  return openListedComputer(computer, { ...rest, computers, refused: true })
}
