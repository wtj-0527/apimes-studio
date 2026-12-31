import type { ListedComputer } from '../../../../src/shared/connector-computer-contract'
import type { RpcClientContextValue } from '../../transport/connection/rpc-client-context-contract'
import { refusalOf } from './computers-service'
import { isPairingRefused } from './pairing-refused'
import type { OnAsked, OpenResult, PhoneComputers } from './phone-computers'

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

type Opener = Pick<PhoneComputers, 'known' | 'open' | 'earlier' | 'keepApart' | 'merge'>
/** Whether a computer is the one an old entry stands for; null when its person left without a word. */
export type AskSame = (name: string) => Promise<boolean | null>

type Opening = {
  computers: Opener
  connections: HostConnections
  signal: AbortSignal
  onAsked: OnAsked
  /** It was seen to refuse this phone, so it is asked without another look. */
  refused?: boolean
}

async function openIt(
  computer: ListedComputer,
  { computers, connections, signal, onAsked, refused = false }: Opening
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
  const result = await computers.open(computer, signal, onAsked, known !== null)
  if (known && result.status === 'opened') {
    // The connection at hand still has the old pairing.
    connections.refreshHostClient(result.hostId)
  }
  return result
}

/** Opens one of the account's computers: the one this phone has, or by asking the computer. One that
 *  turned phones off, or signed out, since then asks its person again. */
export async function openListedComputer(
  computer: ListedComputer,
  { askSame, ...opening }: Opening & { askSame?: AskSame }
): Promise<OpenResult> {
  const result = await openIt(computer, opening)
  if (result.status !== 'opened' || !askSame) {
    return result
  }
  // Only once it is open: until then the old entry is all this phone has of it.
  const { computers, connections, signal } = opening
  const earlier = await computers.earlier(
    computer,
    (hostId) => connections.getState(hostId) === 'connected'
  )
  const isSame = earlier && (await askSame(earlier.name))
  if (signal.aborted) {
    return { status: 'cancelled' }
  }
  if (earlier && isSame) {
    // One that breaks off goes on by itself, so the computer opens either way.
    await computers.merge(result.hostId, earlier).catch(() => undefined)
  } else if (earlier && isSame === false) {
    await computers.keepApart(computer, earlier.hostId)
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
