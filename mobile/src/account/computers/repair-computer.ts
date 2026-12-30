import type { useRouter } from 'expo-router'
import type { HostProfile } from '../../host-catalog/host-profile'
import { loadHosts, peekHosts } from '../../host-catalog/host-store'
import type { RefusedComputer } from './open-listed-computer'
import { isPairingRefused, type RefusalEvidence } from './pairing-refused'

// Held in memory, never in the route: a link must not make a computer ask its person.
let toAsk: RefusedComputer | null = null

/** Home takes the computer to ask once; a later visit asks nothing. */
export function takeComputerToAsk(): RefusedComputer | null {
  const computer = toAsk
  toAsk = null
  return computer
}

/** Pairs again: Home asks a computer that refuses this phone, however it was paired; any other needs a scan.
 *  A page has no key for its computer: it asks for the scan, which the app turns into the request. */
export function repairComputer(
  router: Pick<ReturnType<typeof useRouter>, 'dismissTo' | 'push'>,
  connections: RefusalEvidence,
  hostId: string | undefined
): void {
  const repair = (hosts: HostProfile[]) => {
    const host = hosts.find(({ id }) => id === hostId)
    if (host?.publicKeyB64 && isPairingRefused(connections, host.id)) {
      toAsk = host
      router.dismissTo('/')
    } else {
      router.push('/pair-scan')
    }
  }
  const hosts = peekHosts()
  if (hosts) {
    repair(hosts)
  } else {
    // Any write to the list empties what is held of it.
    void loadHosts().then(repair, () => repair([]))
  }
}
