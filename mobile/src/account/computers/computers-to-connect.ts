import type { ListedComputer } from '../../../../src/shared/connector-computer-contract'
import { reinstalledAs } from '../../../../src/shared/apimes/same-computer'

type KnownHost = { id: string; name: string; publicKeyB64: string; installMark?: string }

/** Whether a host is there now, by this phone's connection or by the account's list. */
export function isHostOnline(
  { id, publicKeyB64 }: Pick<KnownHost, 'id' | 'publicKeyB64'>,
  listed: readonly ListedComputer[],
  isConnected: (hostId: string) => boolean
): boolean {
  return (
    isConnected(id) || listed.some(({ publicKey, online }) => online && publicKey === publicKeyB64)
  )
}

/** The account's computers this phone doesn't have yet, whether by a code or by signing in. One whose
 *  data was wiped stands for its old host, under that host's name; `replaced` are those hosts. */
export function computersToConnect(
  listed: readonly ListedComputer[],
  hosts: readonly KnownHost[],
  isConnected: (hostId: string) => boolean
): { toConnect: ListedComputer[]; replaced: ReadonlySet<string> } {
  const known = new Set(hosts.map((host) => host.publicKeyB64))
  const replaced = new Set<string>()
  const toConnect = listed.flatMap((computer) => {
    if (known.has(computer.publicKey)) {
      return []
    }
    const before = reinstalledAs(computer, hosts, (host) => isHostOnline(host, listed, isConnected))
    if (!before) {
      return [computer]
    }
    if (replaced.has(before.id)) {
      return []
    }
    replaced.add(before.id)
    return [{ ...computer, name: before.name }]
  })
  return { toConnect, replaced }
}
