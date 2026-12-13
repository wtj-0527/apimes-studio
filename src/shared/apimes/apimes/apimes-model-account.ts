// APIMes fork layer (docs/apimes/FORK.md): which account a chat's model runs on, from its id alone. The
// model picker groups its rows by it (APIMes's tab and the agent's own), and a failed chat offers
// the sign-in that account needs: a chat on the agent's own model never asks for a Token Plan.
import { isApimesPickerId, listsOwnModelsBesideApimes } from './apimes-agent-wiring'
import { apimesModelRoute, routesModelPerChat } from './apimes-model-route'

export type ApimesModelAccount = 'apimes' | 'own'

/** The account `id` runs on for `agent`, or null for an agent whose ids do not say (APIMes does
 *  not route it, or routes all of it). Claude Code, Codex, Cline and Goose name their own models
 *  `own/<id>`; the agents that list their own models beside APIMes's name APIMes's by provider
 *  (`apimes/<id>`, DSH's `["apimes-messages","<id>"]`, …). */
export function apimesModelAccount(agent: string, id: string): ApimesModelAccount | null {
  if (routesModelPerChat(agent)) {
    return apimesModelRoute(id)
  }
  if (listsOwnModelsBesideApimes(agent)) {
    return isApimesPickerId(agent, id) ? 'apimes' : 'own'
  }
  return null
}
