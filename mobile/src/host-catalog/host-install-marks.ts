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

/** Keeps each host's mark while its key still names it, to know the computer again once its data is
 *  wiped. Two running with one mark are a copied machine, which is kept for good. */
export function learnInstallMarks(listed: readonly ListedComputer[]): Promise<void> {
  const marks = new Map(listed.map(({ publicKey, installMark }) => [publicKey, installMark]))
  return change((host) => {
    const installMark = marks.get(host.publicKeyB64)
    if (!installMark) {
      return host
    }
    const running = listed.filter((one) => one.online && one.installMark === installMark)
    const known = installMark === host.installMark ? host : { ...host, installMark }
    return running.some(({ publicKey }) => publicKey === host.publicKeyB64)
      ? apart(
          known,
          running.map(({ publicKey }) => publicKey)
        )
      : known
  })
}

/** The two are different computers, so nobody is asked again. */
export function keepHostApart(hostId: string, publicKey: string): Promise<void> {
  return change((host) => (host.id === hostId ? apart(host, [publicKey]) : host))
}
