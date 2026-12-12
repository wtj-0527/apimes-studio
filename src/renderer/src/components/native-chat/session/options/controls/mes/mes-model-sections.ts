// Mes fork layer (docs/mes/FORK.md): the model picker's two accounts. Signed in to APIMes, an agent
// lists APIMes's models and its own account's (apimes-model-catalog.ts). The picker shows them as
// two tabs, APIMes on the left and the agent's own account on the right, each listing only its own
// models below (王总 12-11), so the two read as independent choices.
import type { SessionOptionSelectChoice } from '../../../../../../../../shared/native-chat/input/native-chat-session-options'
import { apimesModelAccount } from '../../../../../../../../shared/mes/apimes/apimes-model-account'

/** What the main process writes on APIMes's rows (APIMES_MODEL_DESCRIPTION). */
const APIMES_DESCRIPTION = 'APIMes'

export type MesModelSection = 'apimes' | 'own'

/** A row's account: the main process marks APIMes's rows before a chat starts; a running chat's
 *  list comes from the agent itself, unmarked, so there the id says (apimes-model-account.ts). */
export function mesModelSection(
  choice: SessionOptionSelectChoice,
  agent?: string
): MesModelSection {
  if (choice.description === APIMES_DESCRIPTION) {
    return 'apimes'
  }
  return (agent && apimesModelAccount(agent, choice.value)) || 'own'
}

/** Whether the rows hold both accounts' models, so the picker shows the two tabs. */
export function mesModelHasBothSections(
  rows: readonly SessionOptionSelectChoice[],
  agent?: string
): boolean {
  const sections = new Set(rows.map((row) => mesModelSection(row, agent)))
  return sections.size > 1
}

/** The tab a picker opens on: the current model's account, else APIMes. */
export function mesModelInitialSection(
  rows: readonly SessionOptionSelectChoice[],
  current: string | undefined,
  agent?: string
): MesModelSection {
  const selected = rows.find((row) => row.value === current)
  return selected ? mesModelSection(selected, agent) : 'apimes'
}
