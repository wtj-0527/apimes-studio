import type { ListedComputer } from '../../../src/shared/connector-computer-contract'
import { mutateStoredHosts } from './host-list-mutation-queue'
import type { StoredHostProfile } from './host-profile'

async function change(edit: (host: StoredHostProfile) => StoredHostProfile): Promise<void> {
  await mutateStoredHosts((hosts) => {
    const next = hosts.map(edit)
    return next.some((host, at) => host !== hosts[at]) ? next : hosts
  })
}

function apart(host: StoredHostProfile, keys: readonly string[]): StoredHostProfile {
  const added = keys.filter((key) => key !== host.publicKeyB64 && !host.apartFrom?.includes(key))
  return added.length > 0 ? { ...host, apartFrom: [...(host.apartFrom ?? []), ...added] } : host
}

/** The host with what its row in the account's list says of its install. */
export function asListed(
  host: StoredHostProfile,
  row: Pick<ListedComputer, 'installMark' | 'copied'> | undefined
): StoredHostProfile {
  const { installMark, copied } = row ?? {}
  if (installMark && (installMark !== host.installMark || host.copied)) {
    return { ...host, installMark, copied: undefined }
  }
  return copied && !host.copied ? { ...host, copied } : host
}

/** Keeps what the account's list says of each host while its key still names it. Two that hold a
 *  connection at once are two computers, for good: one whose data was wiped never comes back under its
 *  old key. One only active lately may be gone already, so that tells nothing. */
export function learnListedComputers(listed: readonly ListedComputer[]): Promise<void> {
  const rows = new Map(listed.map((row) => [row.publicKey, row]))
  const running = listed.flatMap(({ connected, publicKey }) => (connected ? [publicKey] : []))
  return change((host) => {
    const row = rows.get(host.publicKeyB64)
    const marked = asListed(host, row)
    return row?.connected ? apart(marked, running) : marked
  })
}

/** These all answer this phone at once, so none of them is another one. */
export function learnConnectedHosts(hostIds: readonly string[]): Promise<void> {
  return mutateStoredHosts((hosts) => {
    const connected = hosts.filter(({ id }) => hostIds.includes(id))
    const keys = connected.map(({ publicKeyB64 }) => publicKeyB64)
    const next = hosts.map((host) => (connected.includes(host) ? apart(host, keys) : host))
    return next.some((host, at) => host !== hosts[at]) ? next : hosts
  })
}

/** Whether something ever showed that the two are different computers. */
export const areApart = (a: StoredHostProfile, b: StoredHostProfile): boolean =>
  Boolean(a.copied || b.copied) ||
  a.apartFrom?.includes(b.publicKeyB64) === true ||
  b.apartFrom?.includes(a.publicKeyB64) === true

/** The two are different computers, so nobody is asked again. */
export function keepHostApart(hostId: string, publicKey: string): Promise<void> {
  return change((host) => (host.id === hostId ? apart(host, [publicKey]) : host))
}
