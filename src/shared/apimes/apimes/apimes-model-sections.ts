// APIMes fork layer (docs/apimes/FORK.md): the model picker's two accounts, on desktop and phone. An
// agent APIMes routes lists APIMes's models and its own account's (apimes-model-catalog.ts) as two
// tabs, APIMes on the left and the agent's own on the right (王总 12-11). The tabs show whether or
// not either account is signed in, and a tab with no models offers its own sign-in (王总 12-12).
import { isApimesForkActive } from '../../branding/apimes-fork-mode'
import type { SessionOptionSelectChoice } from '../../native-chat/input/native-chat-session-options'
import {
  apimesAgentWiring,
  isApimesPickerId,
  listsOwnModelsBesideApimes
} from './apimes-agent-wiring'

/** What the main process writes on APIMes's rows (APIMES_MODEL_DESCRIPTION). */
const APIMES_DESCRIPTION = 'APIMes'

export type ApimesModelSection = 'apimes' | 'own'

type Choice = Pick<SessionOptionSelectChoice, 'value' | 'description'>

/** A row's account: the main process marks APIMes's rows; a running chat's list comes from the
 *  agent itself, unmarked, so there an agent that names models by provider says it in the id
 *  (`apimes/<id>`, DSH's `["apimes-messages","<id>"]`). Claude Code's and Codex's bare ids are
 *  APIMes's only while marked: signed out of APIMes, their own models are bare too. */
export function apimesModelSection(choice: Choice, agent?: string): ApimesModelSection {
  if (choice.description === APIMES_DESCRIPTION) {
    return 'apimes'
  }
  return agent && listsOwnModelsBesideApimes(agent) && isApimesPickerId(agent, choice.value)
    ? 'apimes'
    : 'own'
}

/** What a tab lists and searches: its own account's models. Frequent alone crosses accounts. */
export function apimesModelTabRows<T extends Choice>(
  rows: readonly T[],
  tab: ApimesModelSection | 'frequent',
  agent?: string
): T[] {
  return tab === 'frequent'
    ? [...rows]
    : rows.filter((row) => apimesModelSection(row, agent) === tab)
}

/** Whether the rows hold both accounts' models. */
export function apimesModelHasBothSections(rows: readonly Choice[], agent?: string): boolean {
  const sections = new Set(rows.map((row) => apimesModelSection(row, agent)))
  return sections.size > 1
}

/** Whether the picker shows the two tabs: always for an agent APIMes routes, so a signed-out
 *  account still has its tab and its sign-in; elsewhere only while both list models. */
export function apimesModelTabbed(rows: readonly Choice[], agent?: string): boolean {
  if (!isApimesForkActive()) {
    return false
  }
  return (
    (agent !== undefined && apimesAgentWiring(agent) !== null) ||
    apimesModelHasBothSections(rows, agent)
  )
}

/** The tab a picker opens on: the current model's account, else the first with models, else
 *  APIMes. */
export function apimesModelInitialSection(
  rows: readonly Choice[],
  current: string | undefined,
  agent?: string
): ApimesModelSection {
  const selected = rows.find((row) => row.value === current)
  if (selected) {
    return apimesModelSection(selected, agent)
  }
  if (rows.length > 0 && rows.every((row) => apimesModelSection(row, agent) === 'own')) {
    return 'own'
  }
  return 'apimes'
}
