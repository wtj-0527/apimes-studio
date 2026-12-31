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

/** Keeps what the account's list says of each host while its key still names it. Two that run at once are
 *  two computers, for good: one whose data was wiped never comes back under its old key. */
export function learnListedComputers(listed: readonly ListedComputer[]): Promise<void> {
  const rows = new Map(listed.map((row) => [row.publicKey, row]))
  const running = listed.flatMap(({ online, publicKey }) => (online ? [publicKey] : []))
  return change((host) => {
    const row = rows.get(host.publicKeyB64)
    if (!row) {
      return host
    }
    const { installMark, copied } = row
    const marked =
      installMark && (installMark !== host.installMark || host.copied)
        ? { ...host, installMark, copied: undefined }
        : copied && !host.copied
          ? { ...host, copied }
          : host
    return row.online ? apart(marked, running) : marked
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
