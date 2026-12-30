import type { RpcClientContextValue } from '../../transport/connection/rpc-client-context-contract'
import { isPairingRefused, type RefusalEvidence } from './pairing-refused'

// Relay can refuse a good credential for a moment, and that clears within about a minute.
const RELAY_REFUSAL_MS = 90_000
// The account's list may have to be had first.
const TRY_AGAIN_MS = 60_000

type Connections = RefusalEvidence &
  Pick<RpcClientContextValue, 'subscribeAllHosts'> & {
    getAllClients: () => readonly { hostId: string }[]
  }

/** Forgets computers that keep refusing this phone. Being off or out of reach is no refusal. */
export function followRefusedComputers({
  connections,
  forget,
  isInUse,
  resumedAt
}: {
  connections: Connections
  forget: (hostId: string, isRefused: () => boolean, byComputer: boolean) => Promise<void>
  /** Its page is open: forgetting it would take away what the person is reading or writing. */
  isInUse: (hostId: string) => boolean
  /** When the app last came back; what Relay said before that is old. */
  resumedAt: () => number | null
}): { check: () => void; stop: () => void } {
  const refusedSince = new Map<string, number>()
  const triedAt = new Map<string, number>()
  let timer: ReturnType<typeof setTimeout> | undefined

  const isRefused = (hostId: string) => isPairingRefused(connections, hostId)
  const isByComputer = (hostId: string) =>
    connections.getState(hostId) === 'auth-failed' || connections.isPairingRejected(hostId)
  const dueAt = (hostId: string, since: number): number => {
    const due = isByComputer(hostId) ? since : Math.max(since, resumedAt() ?? 0) + RELAY_REFUSAL_MS
    return Math.max(due, (triedAt.get(hostId) ?? -Infinity) + TRY_AGAIN_MS)
  }

  function check(): void {
    clearTimeout(timer)
    const now = Date.now()
    const refused = new Set(
      connections
        .getAllClients()
        .map(({ hostId }) => hostId)
        .filter(isRefused)
    )
    for (const hostId of refusedSince.keys()) {
      if (!refused.has(hostId)) {
        refusedSince.delete(hostId)
        triedAt.delete(hostId)
      }
    }
    let next = Infinity
    for (const hostId of refused) {
      const since = refusedSince.get(hostId) ?? now
      refusedSince.set(hostId, since)
      if (isInUse(hostId)) {
        continue
      }
      if (dueAt(hostId, since) <= now) {
        triedAt.set(hostId, now)
        void forget(hostId, () => isRefused(hostId) && !isInUse(hostId), isByComputer(hostId))
      }
      next = Math.min(next, dueAt(hostId, since))
    }
    if (next !== Infinity) {
      timer = setTimeout(check, next - now)
    }
  }

  const unsubscribe = connections.subscribeAllHosts(check)
  check()
  return {
    check,
    stop: () => {
      clearTimeout(timer)
      unsubscribe()
    }
  }
}
