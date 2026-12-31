import type { ListedComputer } from '../../../src/shared/connector-computer-contract'
import { areApart, asListed } from './host-install-marks'
import type { StoredHostProfile } from './host-profile'

/** Two hosts as their person is asked about them. */
export type HostPair = {
  kept: { hostId: string; publicKey: string }
  old: { hostId: string; publicKey: string }
}
/** What the account and the connections say right now. */
export type HostFacts = {
  /** Null while signed in and the account's list can't be had. */
  listed: readonly ListedComputer[] | null
  isConnected: (hostId: string) => boolean
  /** Tried, and not reached. */
  isAway: (hostId: string) => boolean
}

const systemName = (host: StoredHostProfile) => host.lastKnownMachineName ?? host.name

/** The one other host with this one's mark or, `byName`, its name and system where one has no mark. */
function onlyAlike(
  host: StoredHostProfile,
  hosts: readonly StoredHostProfile[],
  byName: boolean
): StoredHostProfile | null {
  const others = hosts.filter((one) => one !== host && !areApart(one, host))
  const marked = others.filter((one) => one.installMark && one.installMark === host.installMark)
  const alike =
    marked.length > 0
      ? marked
      : others.filter(
          (one) =>
            byName &&
            !(one.installMark && host.installMark) &&
            host.lastKnownHostPlatform !== undefined &&
            one.lastKnownHostPlatform === host.lastKnownHostPlatform &&
            systemName(one) === systemName(host)
        )
  return alike.length === 1 ? alike[0]! : null
}

/** The only place that says whether two hosts may be one computer: before its person is asked, on their
 *  yes, and again as the merge is written. Null whenever something speaks against it or can't be told. */
export function mayBeSame(
  stored: readonly StoredHostProfile[],
  keptId: string,
  { listed, isConnected, isAway }: HostFacts
): HostPair | null {
  if (!listed || !isConnected(keptId)) {
    return null
  }
  const rows = new Map(listed.map((row) => [row.publicKey, row]))
  const hosts = stored.map((host) => asListed(host, rows.get(host.publicKeyB64)))
  const kept = hosts.find(({ id }) => id === keptId)
  // A name alone tells nothing unless the service would have seen both of them connected.
  const byName = kept !== undefined && rows.get(kept.publicKeyB64)?.connected === true
  const old = kept && onlyAlike(kept, hosts, byName)
  if (!old || onlyAlike(old, hosts, byName) !== kept || kept.merging || old.merging) {
    return null
  }
  const isGone = isAway(old.id) && !isConnected(old.id) && !rows.get(old.publicKeyB64)?.online
  return isGone && !old.userDisconnected
    ? {
        kept: { hostId: kept.id, publicKey: kept.publicKeyB64 },
        old: { hostId: old.id, publicKey: old.publicKeyB64 }
      }
    : null
}
