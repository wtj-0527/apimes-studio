// Mes fork layer (docs/mes/FORK.md): the model picker's two accounts. Signed in to APIMes, an agent
// that names models by provider lists APIMes's models and then its own account's
// (apimes-model-catalog.ts); each group gets a heading, so the two read as independent choices.
import type { SessionOptionSelectChoice } from '../../../../../../../../shared/native-chat/input/native-chat-session-options'

/** What the main process writes on APIMes's rows (APIMES_MODEL_DESCRIPTION). */
const APIMES_DESCRIPTION = 'APIMes'

export type MesModelSection = 'apimes' | 'own'

export function mesModelSection(choice: SessionOptionSelectChoice): MesModelSection {
  return choice.description === APIMES_DESCRIPTION ? 'apimes' : 'own'
}

/**
 * The section heading each row starts, keyed by the row's value: only while the rows shown hold
 * both sections, at the first shown row of each.
 */
export function mesModelSectionStarts(
  rows: readonly SessionOptionSelectChoice[],
  shown: (choice: SessionOptionSelectChoice) => boolean
): Map<string, MesModelSection> {
  const starts = new Map<string, MesModelSection>()
  const seen = new Set<MesModelSection>()
  for (const row of rows) {
    if (!shown(row)) {
      continue
    }
    const section = mesModelSection(row)
    if (!seen.has(section)) {
      seen.add(section)
      starts.set(row.value, section)
    }
  }
  return seen.size > 1 ? starts : new Map()
}
