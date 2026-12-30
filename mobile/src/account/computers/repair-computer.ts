import type { useRouter } from 'expo-router'
import { peekHosts } from '../../host-catalog/host-store'
import { isPairingRefused, type RefusalEvidence } from './pairing-refused'

// Held in memory, never in the route: a link must not make a computer ask its person.
let toAsk: string | null = null

/** Home takes the computer to ask once; a later visit asks nothing. */
export function takeComputerToAsk(): string | null {
  const publicKey = toAsk
  toAsk = null
  return publicKey
}

/** Pairs again: Home asks a computer the sign-in had opened; one paired by code needs a new scan. */
export function repairComputer(
  router: Pick<ReturnType<typeof useRouter>, 'dismissTo' | 'push'>,
  connections: RefusalEvidence,
  hostId: string | undefined
): void {
  const host = peekHosts()?.find(({ id }) => id === hostId)
  if (host?.openedBy && isPairingRefused(connections, host.id)) {
    toAsk = host.publicKeyB64
    router.dismissTo('/')
  } else {
    router.push('/pair-scan')
  }
}
