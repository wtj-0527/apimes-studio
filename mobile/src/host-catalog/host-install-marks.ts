import type { ListedComputer } from '../../../src/shared/connector-computer-contract'
import { mutateStoredHosts } from './host-list-mutation-queue'
import type { StoredHostProfile } from './host-profile'

async function change(edit: (host: StoredHostProfile) => StoredHostProfile): Promise<void> {
  await mutateStoredHosts((hosts) => {
    const next = hosts.map(edit)
    return next.some((host, at) => host !== hosts[at]) ? next : hosts
  })
}

/** Keeps each host's mark while its key still names it, to know the computer again once its data is wiped. */
export function learnInstallMarks(listed: readonly ListedComputer[]): Promise<void> {
  const marks = new Map(listed.map(({ publicKey, installMark }) => [publicKey, installMark]))
  return change((host) => {
    const installMark = marks.get(host.publicKeyB64)
    return installMark && installMark !== host.installMark ? { ...host, installMark } : host
  })
}

/** The person said this listed computer isn't that host, so they aren't asked again. */
export function keepHostApart(hostId: string, publicKey: string): Promise<void> {
  return change((host) =>
    host.id === hostId && !host.apartFrom?.includes(publicKey)
      ? { ...host, apartFrom: [...(host.apartFrom ?? []), publicKey] }
      : host
  )
}
