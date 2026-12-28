import type { ListedComputer } from '../../../../src/shared/connector-computer-contract'

/** The account's computers this phone doesn't have yet, whether by a code or by signing in. */
export function computersToConnect(
  listed: readonly ListedComputer[],
  hosts: readonly { publicKeyB64: string }[]
): ListedComputer[] {
  const known = new Set(hosts.map((host) => host.publicKeyB64))
  return listed.filter((computer) => !known.has(computer.publicKey))
}
