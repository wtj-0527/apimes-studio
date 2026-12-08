// Mes fork layer (docs/mes/FORK.md): a chat's options add the running model as an "unlisted" row
// when the agent's listing does not name it. Mes empties an agent's listing when neither its own
// login nor APIMes can serve it (apimes-model-catalog.ts withOwnSignInOnly). The unlisted row then
// brought back the agent's built-in default (signed-out Grok runs `auto`), so the picker showed
// "Auto" instead of "No models" and the two sign-ins. With an empty listing, Mes adds no row.
import { isMesForkActive } from '../../../shared/branding/mes-fork-mode'

/** The running model to add as an unlisted row, or undefined where Mes offers no model at all. */
export function mesUnlistedCurrentModel(
  catalog: readonly unknown[],
  current: string | undefined
): string | undefined {
  return isMesForkActive() && catalog.length === 0 ? undefined : current
}
