import { isApimesForkActive } from '../../branding/apimes-fork-mode'
import { explicitRefSourceOf } from '../../connectors/chat-app-registry'
import type { AutomationBotResultsTo } from '../../automations/automation-definition'

/** APIMes fork layer: these reach a bot through Orca's closed connector service, which APIMes' own
 *  doesn't implement, so neither the desktop nor the phone offers them. */
const UNHOSTED_CONNECTOR_IDS: ReadonlySet<string> = new Set(['slack', 'discord', 'linear', 'teams'])

export function isUnhostedConnector(id: string): boolean {
  return isApimesForkActive() && UNHOSTED_CONNECTOR_IDS.has(id)
}

/** Whether a typed or saved place (a ref or link) names one of them. A bare name says nothing. */
export function isUnhostedPlace(place: string): boolean {
  const source = explicitRefSourceOf(place)
  return source !== null && isUnhostedConnector(source)
}

/** Whether an automation's results would go to one of them. */
export function isUnhostedResult(resultsTo: AutomationBotResultsTo): boolean {
  if (typeof resultsTo !== 'object') {
    return false
  }
  return 'channel' in resultsTo
    ? isUnhostedPlace(resultsTo.ref ?? resultsTo.channel)
    : isUnhostedConnector('linear')
}
