import type { ListedComputer } from '../../../../src/shared/connector-computer-contract'

type KnownHost = { publicKeyB64: string; formerKeys?: readonly string[] }

/** The account's computers this phone doesn't have yet, whether by a code or by signing in. */
export function computersToConnect(
  listed: readonly ListedComputer[],
  hosts: readonly KnownHost[]
): ListedComputer[] {
  const known = new Set(hosts.map((host) => host.publicKeyB64))
  // The entry a merged computer left behind; one that runs is a computer of its own after all.
  const former = new Set(hosts.flatMap((host) => host.formerKeys ?? []))
  return listed.filter(
    ({ publicKey, online }) => !known.has(publicKey) && (online || !former.has(publicKey))
  )
}
