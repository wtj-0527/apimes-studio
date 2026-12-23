import { createKeyedUpdateListeners } from './keyed-update-listeners'
import { EMPTY, type HostOrcaUpdate } from './host-orca-update-entry'
const hosts = new Map<string, HostOrcaUpdate>()
export const listeners = createKeyedUpdateListeners()
// One token per computer in use; work for a removed computer holds an old token and writes nothing.
/** Identity only: compared by reference, never read. */
export type HostOrcaUpdateOwner = Record<string, never>
export const owners = new Map<string, HostOrcaUpdateOwner>()
export function ownerOf(hostId: string): HostOrcaUpdateOwner {
  let owner = owners.get(hostId)
  if (!owner) {
    owner = {}
    owners.set(hostId, owner)
  }
  return owner
}

export function write(
  hostId: string,
  next: (update: HostOrcaUpdate) => HostOrcaUpdate,
  owner: HostOrcaUpdateOwner = ownerOf(hostId),
  keyOnly = false
): void {
  if (owners.get(hostId) !== owner) {
    return
  }
  const current = hosts.get(hostId) ?? EMPTY
  const updated = next(current)
  if (updated !== current) {
    hosts.set(hostId, updated)
    listeners.notify([hostId], keyOnly)
  }
}

export const read = (hostId: string): HostOrcaUpdate => hosts.get(hostId) ?? EMPTY

/** Forgets followed updates that are gone; a server its list dropped keeps an update under way. */
export function forgetHostOrcaUpdates(
  forget: (key: string) => boolean,
  options: { evenIfBusy?: boolean } = {}
): void {
  const removed: string[] = []
  for (const key of owners.keys()) {
    if (forget(key) && (options.evenIfBusy === true || !read(key).busy)) {
      owners.delete(key)
      if (hosts.delete(key)) {
        removed.push(key)
      }
    }
  }
  if (removed.length > 0) {
    listeners.notify(removed)
  }
}
