import type { useRouter } from 'expo-router'
import { peekHosts } from '../../host-catalog/host-store'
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

/** Pairs again: Home asks a computer that refuses this phone, however it was paired; any other needs a scan. */
export function repairComputer(
  router: Pick<ReturnType<typeof useRouter>, 'dismissTo' | 'push'>,
  connections: RefusalEvidence,
  hostId: string | undefined
): void {
  const host = peekHosts()?.find(({ id }) => id === hostId)
  if (host && isPairingRefused(connections, host.id)) {
    toAsk = host
    router.dismissTo('/')
  } else {
    router.push('/pair-scan')
  }
}
