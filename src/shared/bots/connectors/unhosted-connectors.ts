import { isApimesForkActive } from '../../branding/apimes-fork-mode'

/** APIMes fork layer: these reach a bot through Orca's closed connector service, which APIMes' own
 *  doesn't implement, so neither the desktop nor the phone offers them. */
const UNHOSTED_CONNECTOR_IDS: ReadonlySet<string> = new Set(['slack', 'discord', 'linear', 'teams'])

export function isUnhostedConnector(id: string): boolean {
  return isApimesForkActive() && UNHOSTED_CONNECTOR_IDS.has(id)
}
